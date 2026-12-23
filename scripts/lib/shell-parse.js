'use strict';
/**
 * shell-parse.js — leer un comando de shell como lo leería el shell, sin ejecutarlo.
 *
 * POR QUÉ EXISTE (2026-09-15, story 6.1): estas piezas estaban en dos hooks distintos —
 * `failed-query-notice.js` (que las exportaba) y `session-collision-guard.js` (que las tenía
 * copiadas sin exportar)— y el freno de producción necesitaba las dos. Una tercera copia era el
 * patrón que este repo ya pagó caro con `release-notes.sh` en 8 repos: ocho copias que divergieron
 * y nadie las mantenía iguales. Definición en un solo lugar; los consumidores la requieren.
 *
 * U1b (12/12, plan de unificación): ES EL LECTOR COMÚN DE COMANDOS. Los otros dos lectores comunes que corrían en
 * paralelo se juntaron acá, movidos tal cual: las fichas de un comando de plataforma (`fichasDePlataforma`, lo que era
 * command-tokens.js) y el lector de cada plataforma pedido por su programa (`lectoresDePlataforma`, lo que era
 * command-readers.js). Sus nombres viejos quedan como reenvío y devuelven lo mismo. Y la lectura del comando entero,
 * `leerComando` (sección 7): qué corre, qué es texto, qué escribe y qué corre de lo escrito, con la tabla de casos de
 * las fichas viejas como prueba. Ningún freno la usa todavía para decidir: pasan de a uno, primero en sombra.
 *
 * Los hooks que la usan tienen sus casos en el banco (`14-retro-pending`, `38-session-collision-guard`,
 * `39-consulta-fallida-notice`, `40-prod-access-guard`): ésa es la red, y se corre al tocar este archivo.
 *
 * STORY 8.14 (2026-10-03) — EL PARTIDOR NO PARTE PALABRAS Y HAY UN EXPANSOR. El partidor cortaba en
 * `{`, `}`, `(` y `)` aunque fueran parte de una palabra: `rm -f …/production-{index,memory}.json` le
 * llegaba al freno como `…/production-`, `index,memory` y `.json`, y la escritura pasaba. Ahora:
 *  - `segmentos()` / `lex()` cortan por PROFUNDIDAD: un grupo `{ …; }` se abre en posición de comando y
 *    se cierra con su `}`; una subshell `( … )` se abre en posición de comando; `$( … )`, `<( … )`,
 *    `>( … )` y la comilla invertida siguen cortando como antes; dentro de una palabra (`a{b,c}`,
 *    `a(b|c)`, `x(N)`, `a=(x y)`, `${(j::)a}`) nada corta. Los patrones de un `case` (`a|b)`) no son
 *    tubería ni subshell. Una comilla escapada fuera de comillas (`\"`, `\'`) no abre comillas.
 *  - `expandWord()` expande UNA palabra como zsh y como bash 3.2 (la unión): llaves y rangos,
 *    alternancia de zsh, calificadores, `$'…'`, `$"…"`, variables y arreglos del propio comando, `~`.
 *    MISMO CONTRATO QUE `expandir`: lo que no resuelve es DESCONOCIDO y vale `*`, nunca «nada».
 *  - `parseSimpleCommand()` separa asignaciones, palabras y TODAS las redirecciones con su operador.
 *  - El presupuesto de expansiones es GLOBAL por comando (`ExpansionBudget`, 4.096) y se calcula ANTES
 *    de generar: una palabra con un rango enorme no se materializa.
 *
 * LÍMITES CONOCIDOS (no son bugs, son el contrato):
 *  - `expandir` no entiende `${VAR:-x}`, ni `$(…)`, ni comillas anidadas: ante algo sin resolver
 *    devuelve `null`, que quien llama tiene que tratar como «no sé» (en el freno: desconocido).
 *  - `variablesDelComando` es un regex sobre el texto: una asignación dentro de un `echo` entra
 *    igual. Falla hacia «sé de más», nunca hacia «no vi nada».
 *  - `tokens` PIERDE las comillas: sirve para saber qué palabra es, no para reconstruir el comando.
 *    Quien necesite distinguir `'…'` de `"…"` (la forma canónica de la puerta) mira el texto crudo.
 *  - `expandWord` no ejecuta nada: no sabe qué archivos existen (un comodín queda como comodín), ni
 *    qué devuelve una sustitución (`$(…)` es desconocido), ni el valor de una variable del entorno
 *    que el comando no define (desconocido, salvo lo que quien llama le pase en `ctx.env`).
 *  - Las rarezas de zsh con `..` que no es un rango (`{1..}` → `1..`) se leen como las dos cosas.
 *  - Los patrones de un `case` no salen en ningún segmento: se comparan contra un valor, no se
 *    ejecutan ni nombran archivos.
 *  - El cuerpo de un heredoc que no alimenta a un shell es texto y se quita; si la palabra no lleva comillas, sus `$(…)`
 *    y comillas invertidas (que zsh y bash sí ejecutan) quedan como comandos, cada uno en su línea.
 *  - El relleno de ceros de un rango sigue a bash y al caso común de zsh; las rarezas de zsh (`{-0..3}`, `{2..5..02}`,
 *    `{01..001}`) no. Ningún nombre protegido lleva dígitos (pase adversarial #38).
 *  - Un carácter de control 0x01 o 0x02 dentro de `$'…'` se lee como «desconocido» (`*`): son las marcas internas.
 */
const os = require('os');

// ── 1. cortar el comando en segmentos (fuera de comillas, sin heredocs) ───────────────────────
// `{ salvoShell: true }` (2026-09-17, retro-pending.js): conserva el cuerpo cuando el heredoc alimenta a
// un SHELL (`bash <<EOF`, `cat <<EOF | sh`) —ahí el cuerpo SON comandos— y lo quita en el resto
// (`node - <<EOF`, `cat > f <<EOF`, `python3 - <<EOF`), donde es texto. Sin la opción, todo igual que siempre.
// Las dos sin recorrer la tira desde cada posición: con un comando largo de `(` o `/`, la forma de antes
// (`(?:^|[\s;&|(])(?:sudo\s+)?(?:\S*\/)?` delante del nombre) crecía con el cuadrado del largo. En SHELL_ANTES ese prefijo
// equivale a mirar el carácter de antes del nombre: un `sudo ` termina en un espacio, y un `…/` siempre tiene delante un
// espacio o el principio del texto. En SHELL_DESPUES el prefijo se mira para atrás, desde un nombre que ya terminó.
const SHELL_ANTES = /(?:^|[\s;&|(/])(?:bash|sh|zsh|dash|ksh)(?:\s+-[A-Za-z]+)*\s*$/;
const SHELL_DESPUES = /(?:bash|sh|zsh|dash|ksh)(?=\s|$)(?<=\|\s*(?:sudo\s+)?(?:\S*\/)?(?:bash|sh|zsh|dash|ksh))/;

// El operador de un heredoc con su palabra, como la escribe el shell: `EOF`, `'EOF'`, `"EOF"`, `\EOF`, `E"OF"`, `'E'OF`.
// Sin `<<<`: eso es una cadena, no un heredoc.
const OPERADOR_HEREDOC = /(?<!<)<<(?!<)-?[ \t]*((?:[^\s'"<>|&;()\\]|\\[^\n]|\$?'[^'\n]*'|\$?"(?:[^"\\\n]|\\[^\n])*")+)/g;

/**
 * El delimitador que usa el shell: la palabra sin sus comillas ni sus barras (`<<\EOF` y `<<E"OF"` cierran en `EOF`), y
 * `$'…'` decodificado (`<<$'E\x4fF'` cierra en `EOF`).
 */
function delimitadorDelShell(palabra) {
  let out = '';
  for (let i = 0; i < palabra.length; i++) {
    const c = palabra[i];
    if (c === '\\') { out += palabra[i + 1] || ''; i++; }
    else if (c === '$' && palabra[i + 1] === "'") { const j = palabra.indexOf("'", i + 2); out += cutAtNul(decodeAnsiC(palabra.slice(i + 2, j))); i = j; }
    else if (c === '$' && palabra[i + 1] === '"') continue;
    else if (c === "'") { const j = palabra.indexOf("'", i + 1); out += palabra.slice(i + 1, j); i = j; }
    else if (c === '"') {
      let j = i + 1;
      for (; j < palabra.length && palabra[j] !== '"'; j++) {
        if (palabra[j] === '\\' && /["\\$`]/.test(palabra[j + 1] || '')) j++;
        out += palabra[j];
      }
      i = j;
    } else out += c;
  }
  return out;
}

/**
 * El texto sin los espacios y tabs de sus puntas. A mano: con `[ \t]+$`, una tirada larga de espacios en el medio de la
 * línea es cuadrática (el motor prueba la tirada desde cada posición) y el freno pasa de su tope de tiempo.
 */
function sinBlancosDeLasPuntas(t) {
  let a = 0;
  let b = t.length;
  while (a < b && (t[a] === ' ' || t[a] === '\t')) a++;
  while (b > a && (t[b - 1] === ' ' || t[b - 1] === '\t')) b--;
  return t.slice(a, b);
}

/**
 * Un renglón como lo compara el shell con la marca de un heredoc: tal cual, y con `<<-` sin los tabuladores de adelante.
 * Un renglón con blancos alrededor de la marca no cierra (T-1010): cerrar antes desfasa el heredoc que sigue
 * (`cat <<A⏎ A⏎cat <<B⏎A⏎gh … | bash⏎B` esconde el `gh`).
 */
function renglonDeCierre(t, conTabs) { return conTabs ? t.replace(/^\t+/, '') : t; }

// el primer renglón `[ini, fin]` de la lista (en orden) que empieza después de `desde`, por búsqueda binaria: recorrerla
// de punta por cada apertura crece al cuadrado con miles de aperturas
function primeroDespues(renglones, desde) {
  let lo = 0;
  let hi = renglones.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (renglones[mid][0] > desde) hi = mid; else lo = mid + 1;
  }
  return renglones[lo];
}

/**
 * Los heredocs del texto, en orden: `{ indice, fin, delim, comillas, resto, cuerpo }`. `indice` es la posición del `<<`
 * y `fin` la del final de la línea que lo cierra. `delim` es el que usa el shell y `comillas` dice si la palabra traía
 * comillas o barras (entonces el shell no expande el cuerpo). `resto` es lo que sigue a la palabra en su línea.
 * La línea de cierre es la marca exacta, como en el shell (con `<<-`, sin los tabuladores de adelante).
 * Un heredoc sin cierre no sale: su texto queda como comandos.
 */
function heredocsPorOperador(texto) {
  const s = String(texto);
  const out = [];
  const lineas = [null, null];                            // por texto de línea, dónde empieza cada una (en orden); [tal cual, sin tabs]
  const lineasDe = (conTabs) => {
    const k = conTabs ? 1 : 0;
    if (lineas[k]) return lineas[k];
    const mapa = new Map();
    for (let ini = 0; ini <= s.length;) {
      let fin = s.indexOf('\n', ini); if (fin < 0) fin = s.length;
      const t = renglonDeCierre(s.slice(ini, fin), conTabs);
      if (!mapa.has(t)) mapa.set(t, []);
      mapa.get(t).push([ini, fin]);
      ini = fin + 1;
    }
    lineas[k] = mapa;
    return mapa;
  };
  const re = new RegExp(OPERADOR_HEREDOC.source, 'g');
  // dos heredocs en una línea (`cat <<A; python3 - <<B`): el cuerpo del segundo empieza donde cierra el primero
  let lineaPrevia = -1;
  let finPrevio = -1;
  let m;
  while ((m = re.exec(s))) {
    if (lineaPrevia >= 0 && m.index > lineaPrevia && m.index < finPrevio) { re.lastIndex = finPrevio; continue; }
    const finLinea = s.indexOf('\n', re.lastIndex);
    if (finLinea < 0) break;
    // `<<EO\` y en la línea siguiente `F`: bash junta las dos líneas y cierra en `EOF`. No se adivina: el texto queda
    // como comandos, que es el lado que frena.
    if (s[re.lastIndex] === '\\' && s[re.lastIndex + 1] === '\n') continue;
    const delim = delimitadorDelShell(m[1]);
    const desde = finLinea === lineaPrevia ? finPrevio : finLinea;
    const cierre = primeroDespues(lineasDe(/^<<-/.test(m[0])).get(delim) || [], desde);
    if (!cierre) continue;
    out.push({
      indice: m.index, fin: cierre[1], delim, comillas: /[\\'"]/.test(m[1]),
      resto: s.slice(re.lastIndex, finLinea), cuerpo: cierre[0] > desde + 1 ? s.slice(desde + 1, cierre[0] - 1) : '',
    });
    lineaPrevia = finLinea;
    finPrevio = cierre[1];
  }
  return out;
}

/**
 * Los heredocs del texto leídos con UN lector, como los lee el shell: una sola pasada que sabe de comillas (`'…'`,
 * `"…"`, `$'…'`), de sustituciones (`$(…)`, comillas invertidas, `${…}`), de cuentas (`$((…))`, `((…))`), de comentarios
 * y de los cuerpos de heredoc. Un `<<` adentro de una comilla, de un comentario, de una cuenta o del cuerpo de otro
 * heredoc es texto, y su cuerpo no se esconde. El cuerpo empieza en el primer salto de línea que no está adentro de una
 * comilla, como en el shell. Misma forma de salida que `heredocsPorOperador`.
 *
 * Es la segunda lectura del freno de producción (`conLectura`): la primera (`heredocsPorOperador`) toma todo `<<` por
 * heredoc. Ninguna sola es segura: la primera esconde lo que sigue a un `<<` que era texto, y ésta, si se equivoca al
 * leer una comilla, deja como comandos un cuerpo que era texto. Por eso el freno juzga las dos y frena si una frena.
 * Límites: un `)` del patrón de un `case` adentro de `$(…)` la cierra antes de tiempo, y en zsh algunas formas de
 * comillas no son las de bash. Si se equivoca, la otra lectura sigue en pie.
 * `avisos` (opcional): un objeto donde anota `sinCierre` (un heredoc sin su renglón de cierre) y `comillaAbierta` (el
 * texto termina adentro de una comilla). No cambia lo que devuelve.
 */
function heredocsLeidos(texto, avisos) {
  const s = String(texto);
  const out = [];
  // la pila de contextos: 'cmd' (afuera o adentro de `$(…)`), '"', "'", "$'", '${' y 'cuenta'
  const pila = [{ t: 'cmd', parens: 0 }];
  const tope = () => pila[pila.length - 1];
  let pendientes = [];
  const enComando = () => tope().t === 'cmd';
  const re = new RegExp(OPERADOR_HEREDOC.source, 'y');
  // de cada delimitador, desde dónde ya se sabe que no tiene renglón de cierre: tampoco lo tiene más adelante, y no se
  // vuelve a buscar (con miles de `<<X` sin cerrar, buscarlo en cada renglón crecía al cuadrado)
  const sinCierreDesde = new Map();
  // al salto de línea de un comando: los cuerpos de los heredocs pendientes, en orden. Devuelve dónde sigue la lectura
  const leerCuerpos = (nl) => {
    let desde = nl;                                        // el salto de línea anterior al cuerpo
    for (const p of pendientes) {
      let cierre = null;
      const sabido = sinCierreDesde.get(p.delim);
      if (sabido === undefined || desde + 1 < sabido) for (let ini = desde + 1; ini <= s.length;) {
        let fin = s.indexOf('\n', ini); if (fin < 0) fin = s.length;
        if (renglonDeCierre(s.slice(ini, fin), p.conTabs) === p.delim) { cierre = [ini, fin]; break; }
        if (fin >= s.length) break;
        ini = fin + 1;
      }
      // sin cierre no sale, como en la otra lectura: lo que sigue se lee como comandos
      if (!cierre) {
        if (sabido === undefined || desde + 1 < sabido) sinCierreDesde.set(p.delim, desde + 1);
        if (avisos) avisos.sinCierre = true; pendientes = []; return nl;
      }
      out.push({
        indice: p.indice, fin: cierre[1], delim: p.delim, comillas: p.comillas,
        resto: s.slice(p.restoDesde, nl), cuerpo: cierre[0] > desde + 1 ? s.slice(desde + 1, cierre[0] - 1) : '',
      });
      desde = cierre[1];
    }
    pendientes = [];
    return desde;
  };
  for (let j = 0; j < s.length; j++) {
    const c = s[j];
    const t = tope().t;
    if (t === "'") { if (c === "'") pila.pop(); continue; }
    if (t === "$'") { if (c === '\\') j++; else if (c === "'") pila.pop(); continue; }
    if (c === '\\') {
      // `\` y salto de línea junta las dos líneas: no es el salto que abre un cuerpo
      j++;
      continue;
    }
    if (t === '"') {
      if (c === '"') pila.pop();
      else if (c === '$' && s[j + 1] === '(' && s[j + 2] === '(') { pila.push({ t: 'cuenta', parens: 0 }); j += 2; }
      else if (c === '$' && s[j + 1] === '(') { pila.push({ t: 'cmd', parens: 0, cierra: ')' }); j++; }
      else if (c === '$' && s[j + 1] === '{') { pila.push({ t: '${' }); j++; }
      else if (c === '$' && s[j + 1] === '[') { pila.push({ t: 'cuenta', parens: 0, corchete: true }); j++; }
      else if (c === '`') j = finDeSustitucion(s, j) - 1;
      continue;
    }
    if (t === 'cuenta') {
      const abre = tope().corchete ? '[' : '(';
      const cierra = tope().corchete ? ']' : ')';
      if (c === abre) tope().parens++;
      else if (c === cierra) {
        if (tope().parens > 0) tope().parens--;
        else if (tope().corchete) pila.pop();
        else if (s[j + 1] === ')') { pila.pop(); j++; }
      }
      continue;
    }
    // de acá en adelante: comando, comilla invertida o `${…}`, donde las comillas abren
    if (c === '$' && s[j + 1] === '$') { j++; continue; }
    if (c === '$' && s[j + 1] === "'") { pila.push({ t: "$'" }); j++; continue; }
    if (c === "'") { pila.push({ t: "'" }); continue; }
    if (c === '"') { pila.push({ t: '"' }); continue; }
    if (c === '$' && s[j + 1] === '(' && s[j + 2] === '(') { pila.push({ t: 'cuenta', parens: 0 }); j += 2; continue; }
    if (c === '$' && s[j + 1] === '(') { pila.push({ t: 'cmd', parens: 0, cierra: ')' }); j++; continue; }
    if (c === '$' && s[j + 1] === '{') { pila.push({ t: '${' }); j++; continue; }
    // `$[ … ]`, la cuenta vieja de bash y de zsh: su `<<` es un corrimiento
    if (c === '$' && s[j + 1] === '[') { pila.push({ t: 'cuenta', parens: 0, corchete: true }); j++; continue; }
    if (t === '${') { if (c === '}') pila.pop(); continue; }
    // lo de entre comillas invertidas llega hasta la próxima comilla invertida sin escapar, haya lo que haya adentro
    // (comillas, `#`): se salta entero, y un `<<` adentro queda para la otra lectura
    if (c === '`') { j = finDeSustitucion(s, j) - 1; continue; }
    // `((…))` es una cuenta donde aparezca: suelta, tras `while`, `for`, `time`, o como cuerpo de una función. Si eran dos
    // subshells (`((a); b)`), esta lectura difiere de la otra y el freno juzga las dos
    if (c === '(' && s[j + 1] === '(') { pila.push({ t: 'cuenta', parens: 0 }); j++; continue; }
    if (c === '(') { tope().parens++; continue; }
    if (c === ')') {
      if (tope().parens > 0) tope().parens--;
      else if (tope().cierra === ')') pila.pop();
      continue;
    }
    // un comentario: `#` al empezar una palabra, hasta el fin del renglón (el salto de línea no es parte de él). Los blancos
    // del shell son el espacio, el tab y el salto: después de un `\r` (`a\r#b`) el `#` sigue la palabra
    if (c === '#' && (j === 0 || /[ \t\n;&|()]/.test(s[j - 1]))) {
      const fin = s.indexOf('\n', j);
      if (fin < 0) break;
      j = fin - 1;
      continue;
    }
    if (c === '<' && s[j + 1] === '<' && s[j + 2] !== '<' && s[j - 1] !== '<' && enComando()) {
      re.lastIndex = j;
      const m = re.exec(s);
      if (!m) { j++; continue; }
      // `<<EO\` y en la línea siguiente `F`: como en la otra lectura, no es un heredoc
      if (s[re.lastIndex] === '\\' && s[re.lastIndex + 1] === '\n') { j = re.lastIndex - 1; continue; }
      pendientes.push({ indice: j, delim: delimitadorDelShell(m[1]), comillas: /[\\'"]/.test(m[1]), restoDesde: re.lastIndex, conTabs: /^<<-/.test(m[0]) });
      j = re.lastIndex - 1;
      continue;
    }
    if (c === '\n' && pendientes.length && enComando()) j = leerCuerpos(j);
  }
  if (avisos) {
    if (pendientes.length) avisos.sinCierre = true;                 // el `<<` está en el último renglón
    if (pila.some((x) => x.t === '"' || x.t === "'" || x.t === "$'")) avisos.comillaAbierta = true;
  }
  return out;
}

// La lectura de heredocs que usan `heredocs()` y todo lo que la llama (`sinHeredocs`, `segmentos`). La de siempre es
// 'operador'; el freno de producción juzga además con 'comillas' (ver `heredocsLeidos`).
let LECTURA = 'operador';
/** Corre `fn` con la lectura `nombre` ('operador' o 'comillas') y vuelve a la de antes. */
function conLectura(nombre, fn) {
  if (nombre !== 'operador' && nombre !== 'comillas') throw new Error(`no conozco la lectura ${nombre}`);
  const antes = LECTURA;
  LECTURA = nombre;
  try { return fn(); } finally { LECTURA = antes; }
}
/** Los heredocs con la lectura en curso. */
function heredocs(texto) {
  return LECTURA === 'comillas' ? heredocsLeidos(texto) : heredocsPorOperador(texto);
}
/** ¿Las dos lecturas dan los mismos heredocs? Si no, el freno juzga las dos. */
function lecturasCoinciden(texto) {
  const clave = (l) => l.map((h) => `${h.indice}:${h.fin}`).join(',');
  return clave(heredocsPorOperador(texto)) === clave(heredocsLeidos(texto));
}

function sinHeredocs(cmd, opciones) {
  const s = String(cmd);
  // bash acepta cualquier palabra como delimitador (END-DOC, EOF.1), con o sin comillas.
  // 🔴 El RESTO de la línea del `<<` se conserva (2026-09-16): `cat <<EOF > destino` y `cat <<EOF | bash`
  // son comandos de verdad —la redirección y la tubería las ejecuta el shell—, y borrarlos junto con el
  // cuerpo dejaba al freno de producción sin ver que el heredoc iba a parar a un archivo protegido o a
  // un shell. Sólo el cuerpo es texto; la línea del operador no.
  let out = '';
  let desde = 0;
  let inicioDeLinea = 0;                                  // en `out`, dónde van las líneas de lo que corre del cuerpo
  // (el renglón del heredoc anterior, `[ini, fin]`: con miles de heredocs en un renglón, buscar su comienzo desde cada
  // uno crece al cuadrado)
  let renglonIni = 0;
  let renglonFin = -1;
  for (const h of heredocs(s)) {
    if (h.indice > renglonFin) {
      renglonIni = s.lastIndexOf('\n', h.indice - 1) + 1;
      renglonFin = s.indexOf('\n', h.indice);
      if (renglonFin < 0) renglonFin = s.length;
    }
    const alimentaShell = opciones && opciones.salvoShell && (SHELL_ANTES.test(s.slice(renglonIni, h.indice)) || SHELL_DESPUES.test(h.resto));
    const corre = alimentaShell || h.comillas ? [] : comandosDelCuerpo(h.cuerpo);
    if (h.indice < desde) {
      // otro heredoc de la misma línea: su marca ya quedó en el resto del anterior y su cuerpo sigue al de aquél
      if (alimentaShell) out += s.slice(desde, h.fin);
      else if (corre.length) {
        const lineas = `${corre.join('\n')}\n`;
        out = out.slice(0, inicioDeLinea) + lineas + out.slice(inicioDeLinea);
        inicioDeLinea += lineas.length;
      }
      desde = h.fin;
      continue;
    }
    // lo que corre del cuerpo va en sus propias líneas, antes del comando del `<<` (el shell lo corre antes de dárselo):
    // la línea del `<<` no cambia de forma, y un comando que viene de líneas anteriores (`a |`, `a &&`, `a \`) se toma entero
    let ini = s.lastIndexOf('\n', h.indice - 1) + 1;
    while (ini > desde && SIGUE_EN_LA_LINEA.test(s.slice(desde, ini))) ini = s.lastIndexOf('\n', ini - 2) + 1;
    if (ini < desde) ini = desde;
    out += s.slice(desde, ini);
    if (corre.length) out += `${corre.join('\n')}\n`;
    inicioDeLinea = out.length;
    out += s.slice(ini, h.indice);
    out += alimentaShell ? s.slice(h.indice, h.fin) : ` __HEREDOC__${h.resto}`;
    desde = h.fin;
  }
  return out + s.slice(desde);
}

// una línea que no termina el comando: sigue con `\`, con una tubería o con `&&`/`||`
const SIGUE_EN_LA_LINEA = /(?:\\|\|\|?|&&)[ \t]*\n$/;

/**
 * Los comandos que el shell corre al armar el cuerpo de un heredoc sin comillas: el texto de cada `$(…)` y comilla
 * invertida, con sus saltos de línea. El texto alrededor es texto: sus comillas no abren nada, así que cada sustitución
 * se mide desde donde empieza. `\$(` y `` \` `` son literales; una sustitución sin cierre se lleva el resto del cuerpo,
 * que es el lado que frena. Una barra al final de una línea la junta con la siguiente, como hace el shell en el cuerpo
 * (`$\` y en la otra línea `(rm …)` es un `$(rm …)`).
 */
function comandosDelCuerpo(crudo) {
  let cuerpo = '';
  for (let i = 0; i < crudo.length; i++) {
    if (crudo[i] === '\\' && crudo[i + 1] === '\n') { i++; continue; }
    cuerpo += crudo[i];
    if (crudo[i] === '\\' && i + 1 < crudo.length) cuerpo += crudo[++i];
  }
  const out = [];
  for (let i = 0; i < cuerpo.length; i++) {
    if (cuerpo[i] === '\\') { i++; continue; }
    if (cuerpo[i] === '`') {
      const fin = finDeSustitucion(cuerpo, i);
      const cerro = fin <= cuerpo.length && cuerpo[fin - 1] === '`' && fin - 1 > i;
      out.push(cuerpo.slice(i + 1, cerro ? fin - 1 : fin).replace(/\\([`\\$])/g, '$1'));
      i = fin - 1;
    } else if (cuerpo[i] === '$' && cuerpo[i + 1] === '(') {
      // `$((…))` también: si no es una cuenta, bash lo corre como comando; y una cuenta puede traer su `$(…)`
      const resto = cuerpo.slice(i);
      const k = cierreDe(resto, 1);
      out.push(k < 0 ? resto.slice(2) : resto.slice(2, k));
      i += k < 0 ? resto.length : k;
    }
  }
  return out;
}

/**
 * Desde `s[i]` (una comilla de apertura: `'`, `"` o el `$` de `$'`), el índice JUSTO DESPUÉS de su cierre,
 * o `s.length` si no cierra. En simples el backslash no escapa; en dobles y en `$'…'` sí.
 */
function finDeComillas(s, i) {
  // 🔴 `$'…'` sólo si quien llama arranca en el `$`: mirar `s[i - 1] === '$'` tomaba como ANSI-C la comilla de `\$'…'` y de
  // `$$'…'`, donde `\'` NO escapa, y el partidor escondía los comandos de después (8.14 #31)
  const ansi = s[i] === '$';
  if (ansi) i++;
  const q = s[i];
  const escapa = q === '"' || ansi;
  for (let j = i + 1; j < s.length; j++) {
    if (escapa && s[j] === '\\') { j++; continue; }
    // 🔴 en `"…"` una sustitución trae sus propias comillas: `"x=$(git -C "$D" rev-parse HEAD)"` es UNA palabra. Cerrar
    // en la primera `"` de adentro partía el comando en cualquier lado, y su `&&` interno pasaba a cortar segmentos
    // (story 8.14, medido con measure-guard sobre comandos reales: un freno falso)
    if (q === '"' && s[j] === '$' && (s[j + 1] === '(' || s[j + 1] === '{')) { const k = cierreDe(s, j + 1); if (k >= 0) { j = k; continue; } }
    if (q === '"' && s[j] === '`') { j = finDeSustitucion(s, j) - 1; continue; }
    if (s[j] === q) return j + 1;
  }
  return s.length;
}

/**
 * El índice del cierre que corresponde a la apertura `s[i]` (`(` o `{`), saltando comillas, escapes,
 * comillas invertidas y aperturas anidadas del mismo tipo. -1 si no cierra.
 */
// 🔴 Una sola pasada por texto (con dos pilas), no una búsqueda por cada apertura: buscar el cierre desde cada
// `(` de un comando de 32 KB lleno de paréntesis sin cerrar es cuadrático, y el freno tiene reloj (AC 15).
const CIERRES = new Map();
function mapaDeCierres(s) {
  let m = CIERRES.get(s);
  if (m) return m;
  m = new Map();
  // la pila lleva las aperturas y los contextos: dentro de `"…"` sólo cuentan `$(`, `${` y la comilla invertida;
  // dentro de esos, todo vuelve a contar (comillas incluidas) hasta su cierre
  const pila = [];
  const root = {};                                                   // el contexto de afuera de todo (para sus `case`)
  const frame0 = () => (pila.length ? pila[pila.length - 1] : root);   // el contexto de ahora (sus heredocs pendientes)
  const cerrar = (tipo, j) => {
    for (let k = pila.length - 1; k >= 0; k--) {
      const e = pila[k];
      if (e.t === '"' || e.t === '`') return;                       // no se cruza un contexto de comillas
      if (e.t === tipo) { pila.length = k; m.set(e.i, j); return; }
    }
  };
  for (let j = 0; j < s.length; j++) {
    const c = s[j];
    const tope = pila.length ? pila[pila.length - 1].t : null;
    if (c === '\\') { j++; continue; }
    if (tope === '"') {
      if (c === '"') pila.pop();
      else if (c === '$' && (s[j + 1] === '(' || s[j + 1] === '{')) { pila.push({ t: s[j + 1], i: j + 1, param: s[j + 1] === '{', enDobles: true }); j++; }
      else if (c === '`') pila.push({ t: '`' });
      continue;
    }
    if (c === '`') { if (tope === '`') pila.pop(); else pila.push({ t: '`' }); continue; }
    if (c === '$' && s[j + 1] === '$') { j++; continue; }                // `$$` (el pid): su `'` siguiente no es `$'…'`
    // adentro de un `${x:-…}` (o `-`, `=`, `+`, `?`) que está entre comillas dobles (`"${x:-'}"`), bash toma la `'`
    // como una letra: no abre nada. En `"${x%'…'}"` (y `#`, `/`) sí es comilla
    const arriba = pila.length ? pila[pila.length - 1] : null;
    const enParamDeDobles = !!(arriba && arriba.param && arriba.enDobles
      && /^(?:[A-Za-z_]\w*|\d+|[@*#?$!-])(?:\[[^\]]*\])?:?[-=+?]/.test(s.slice(arriba.i + 1, j)));
    if (!enParamDeDobles && (c === "'" || (c === '$' && s[j + 1] === "'"))) { j = finDeComillas(s, j) - 1; continue; }
    if (c === '"') { pila.push({ t: '"' }); continue; }
    // un heredoc (`<<FIN`, `<<'FIN'`, `<<-FIN`): su cuerpo, desde el renglón siguiente hasta el de cierre, es texto. Sin
    // esto, en `"$(cat <<'EOF'⏎it's⏎EOF⏎)"` la comilla del cuerpo abría una y la sustitución no cerraba. Sólo con un
    // delimitador que empieza con letra y con su renglón de cierre escrito (`$((1<<2))` y `$((x<<y))` no son heredocs)
    if (c === '<' && s[j + 1] === '<' && s[j + 2] !== '<' && s[j - 1] !== '<') {
      const h = /^<<(-?)[ \t]*(?:'([A-Za-z_][\w.-]*)'|"([A-Za-z_][\w.-]*)"|\\?([A-Za-z_][\w.-]*))/.exec(s.slice(j, j + 80));
      if (h) {
        const delim = h[2] || h[3] || h[4];
        const conTabs = h[1] === '-';
        (frame0().heredocs = frame0().heredocs || []).push({ delim, conTabs });
        j += h[0].length - 1;
        continue;
      }
    }
    if (c === '\n' && frame0().heredocs && frame0().heredocs.length) {
      let k = j + 1;
      const pendientes = frame0().heredocs;
      frame0().heredocs = [];
      let todos = true;
      for (const { delim, conTabs } of pendientes) {
        let hallado = false;
        while (k <= s.length) {
          const fin = s.indexOf('\n', k);
          const renglon = s.slice(k, fin < 0 ? s.length : fin);
          k = fin < 0 ? s.length + 1 : fin + 1;
          if ((conTabs ? renglon.replace(/^\t+/, '') : renglon) === delim) { hallado = true; break; }
        }
        if (!hallado) { todos = false; break; }
      }
      if (todos) { j = Math.min(k, s.length) - 1; continue; }
      continue;
    }
    // un comentario (`#` al empezar una palabra) llega al fin del renglón: su `)` no cierra nada. Sin esto, en
    // `"$(# nota )⏎git push)"` la sustitución cerraba en el `)` del comentario y el empuje quedaba como texto
    if (c === '#' && tope !== '`' && !(arriba && arriba.param) && (j === 0 || /[\s;&|(]/.test(s[j - 1]))) {
      const fin = s.indexOf('\n', j);
      j = (fin < 0 ? s.length : fin) - 1;
      continue;
    }
    // 🔴 los patrones de un `case`: su `)` no cierra nada. Sin esto, en `"$(case a in a) echo x;; esac; rm …)"` la
    // sustitución cerraba en el `)` del patrón y el resto quedaba como texto que nadie juzgaba (8.14 #33)
    // cada contexto de comando lleva sus `case` abiertos: 'subject' (antes del `in`), 'pattern' o 'body'
    const frame = pila.length ? pila[pila.length - 1] : root;
    if (!frame.param) {
      const cases = frame.cases;
      const st = cases && cases.length ? cases[cases.length - 1] : null;
      if (st && st !== 'subject' && c === 'e' && wordAt(s, j, 'esac') && atCommandPosition(s, j)) { cases.pop(); j += 3; continue; }
      if (st === 'subject' && c === 'i' && /\s/.test(s[j - 1]) && wordAt(s, j, 'in')) { cases[cases.length - 1] = 'pattern'; j++; continue; }
      if (st === 'pattern' && c === ')') { cases[cases.length - 1] = 'body'; continue; }
      if (st === 'body' && c === ';' && /[;&|]/.test(s[j + 1] || '')) {
        cases[cases.length - 1] = 'pattern'; j++; if (s[j] === ';' && s[j + 1] === '&') j++;     // `;;`, `;&`, `;|`, `;;&`
        continue;
      }
      if (c === 'c' && wordAt(s, j, 'case') && atCommandPosition(s, j)) { (frame.cases = cases || []).push('subject'); j += 3; continue; }
    }
    // dentro de `${…}` una `{` suelta no anida: bash cierra la variable en la primera `}` (8.14 #15, #36)
    if (c === '$' && s[j + 1] === '{') { pila.push({ t: '{', i: j + 1, param: true }); j++; continue; }
    if (c === '{' && tope === '{' && pila[pila.length - 1].param) continue;
    if (c === '(' || c === '{') pila.push({ t: c, i: j });
    else if (c === ')') cerrar('(', j);
    else if (c === '}') cerrar('{', j);
  }
  if (CIERRES.size > 256) CIERRES.clear();
  CIERRES.set(s, m);
  return m;
}
/** ¿El carácter `s[k]` está escapado? (una cantidad impar de barras invertidas justo antes) */
function isEscaped(s, k) {
  let b = 0;
  while (k - 1 - b >= 0 && s[k - 1 - b] === '\\') b++;
  return b % 2 === 1;
}
/** ¿`s` tiene la palabra `w` en `j`, terminada en un blanco, un separador o el fin? */
function wordAt(s, j, w) {
  return s.startsWith(w, j) && (j + w.length >= s.length || /[\s;&|()]/.test(s[j + w.length]));
}
/** ¿`s[j]` está en posición de comando? (al principio, después de un separador o de una palabra reservada) */
const RESERVED_BEFORE = /(?:^|[\s;&|(])(?:then|do|else|elif|if|while|until|in|!)$/;
function atCommandPosition(s, j) {
  let k = j - 1;
  while (k >= 0 && (s[k] === ' ' || s[k] === '\t')) k--;
  if (k < 0 || /[;&|(\n{]/.test(s[k])) return true;
  return RESERVED_BEFORE.test(s.slice(Math.max(0, k - 6), k + 1));
}
function cierreDe(s, i) {
  const k = mapaDeCierres(s).get(i);
  return k === undefined ? -1 : k;
}

/** Desde una sustitución (`$(`, `<(`, `>(`, `=(` o comilla invertida) en `s[i]`, el índice justo después de su fin. */
function finDeSustitucion(s, i) {
  if (s[i] === '`') {
    for (let j = i + 1; j < s.length; j++) { if (s[j] === '\\') { j++; continue; } if (s[j] === '`') return j + 1; }
    return s.length;
  }
  const k = cierreDe(s, i + 1);
  if (k >= 0) return k + 1;
  // El mapa de cierres saltea el cuerpo de un heredoc (es texto), pero el lector lee como comando el cuerpo de uno que
  // corre un shell: un `$(` de ese cuerpo no tenía cierre, y todo lo que seguía quedaba pegado en una sola palabra
  // (`D=$(date)⏎sqlcmd … || exit 1`: el `||` era el servidor, T-1763). Se busca el cierre desde donde empieza
  const resto = s.slice(i);
  const k2 = cierreDe(resto, 1);
  return k2 < 0 ? s.length : i + k2 + 1;
}

// Palabras reservadas tras las que se sigue en posición de comando (`if (…)`, `then { …; }`).
// 🔴 La última puede ir PEGADA al `(` (`then(…)`, `do(…)`, `time(…)`, `!(…)` en bash), y cuentan las cabezas de los comandos
// compuestos de zsh: `repeat N (…)`, `for i (…) (…)`, `if [[ … ]] (…)`, `while (( … )) (…)`, `coproc (…)`. Leídas como
// paréntesis de palabra, la subshell entera era UN argumento y todas las reglas del freno quedaban ciegas (8.14 #39).
// `time -p (…)` y `coproc NOMBRE (…)` también (repaso de seguridad de la tanda A): con la bandera o el nombre en el medio,
// el subshell quedaba como UNA palabra, el programa del comando. `select`/`foreach` con su lista entre paréntesis (zsh).
const COMMAND_HEAD = String.raw`(?:if|then|else|elif|do|while|until|time(?:\s+-[A-Za-z-]*)*|!|coproc(?:\s+[A-Za-z_]\w*)?|repeat\s+\S+`
  + String.raw`|(?:for|select|foreach)\s+[A-Za-z_]\w*(?:\s+[A-Za-z_]\w*)*\s*\([^()]*\)`
  + String.raw`|(?:if|elif|while|until)\s*(?:\[\[(?:[^\]]|\][^\]])*\]\]|\(\((?:[^)]|\)[^)])*\)\)))`;
const POSICION_DE_COMANDO = new RegExp(String.raw`^\s*(?:${COMMAND_HEAD}\s+)*(?:${COMMAND_HEAD})?$`);
// Se pregunta en cada `(` y en cada `{`. Con mucho texto acumulado se responde que sí sin recorrerlo: cortar ahí hace mirar
// como comando lo que sigue, que es el lado seguro, y evita que un renglón largo tarde más que el tope del gancho.
const MAX_ANTES_DE_COMANDO = 2048;
const enPosicionDeComando = (cur) => cur.length > MAX_ANTES_DE_COMANDO || POSICION_DE_COMANDO.test(cur);
const ABRE_CASE = /^\s*case\s+(?:"[^"]*"|'[^']*'|[^\s"'])+\s+in\s$/;
const FUNCION = /\(\s*\)/y;                   // `f()`, `f ()`: definición de función (sticky: sin copiar el resto)
// ¿`cur` termina en una palabra sin `=`, que podría ser el nombre de una función? Mira sólo esa palabra y con tope: se
// pregunta en cada `(`. Pasado el tope responde que sí: lo decide `FUNCION`, y un nombre largo no esconde el cuerpo.
const MAX_NOMBRE_DE_FUNCION = 256;
function terminaEnNombre(cur) {
  let fin = cur.length;
  while (fin > 0 && /\s/.test(cur[fin - 1])) fin--;
  let i = fin;
  while (i > 0 && !/\s/.test(cur[i - 1])) {
    if (cur[i - 1] === '=') return false;
    if (fin - i >= MAX_NOMBRE_DE_FUNCION) return true;
    i--;
  }
  return i < fin;
}
// `>!`, `>>!`, `>>|`, `&>!`, `>&!`, `>>&`… son de zsh (pisar o agregar aunque esté `noclobber`): el destino es un archivo
// (8.14 #4: leído como `>` con destino `!`, el archivo real quedaba como argumento del programa)
const OPERADOR_REDIR = /&>>[|!]?|&>[|!]?|>>&[|!]?|<<<|<<-|<<|<>|<&|>>[|!]?|>&[|!]?|>[|!]?|</y;
const NOMBRE_VAR = /[A-Za-z_]\w*/y;
const MODIFICADOR_Y = /:(?:gs|[aAcehlpqQrstux&])/y;

/**
 * El partidor: corta el texto en segmentos con el separador que los SIGUE. No saca heredocs (eso es
 * `segmentos`). `{ keepSubst: true }` deja `$(…)`, la comilla invertida y `<(…)`/`>(…)` DENTRO de la
 * palabra (sin cortar), para que quien llama sepa qué argumento arma cada sustitución; su texto se
 * saca con `substitutions()` y se juzga aparte.
 * @returns {{texto:string, sep:string}[]}
 */
// por segmento con grupos: todos los separadores que el partidor juntó en su `sep` (`lex`), en orden
const SEPARATORS_SEEN = new WeakMap();
function lex(texto, opciones) {
  const keep = !!(opciones && opciones.keepSubst);
  // `conGrupos`: cada segmento lleva `grupos`, los subshells y grupos abiertos donde está, de afuera hacia adentro:
  // `{ id, k }` con `k` 'sub' (`( … )`), 'grupo' (`{ …; }`) o 'funcion' (el cuerpo de `f() { …; }`)
  const conGrupos = !!(opciones && opciones.conGrupos);
  const s = String(texto);
  const n = s.length;
  const out = [];
  let cur = '';
  let ids = 0;
  let finDeFuncion = -1;                                          // dónde terminó el último `f()`
  const abiertos = () => pila.filter((p) => p.id).map((p) => ({ id: p.id, k: p.k }));
  const corte = (sep, grupos) => {
    out.push(conGrupos ? { texto: cur, sep, grupos: grupos || abiertos() } : { texto: cur, sep });
    cur = '';
  };
  // contextos de COMANDO: dentro de cada uno se corta en `;`, `|`, `&&`… — `top`, `$(`, subshell, `<(`,
  // grupo `{ …; }`, comilla invertida y `case`. Cada uno lleva su pila de contextos de PALABRA (`w`):
  // `${…}` y paréntesis de palabra, donde nada corta; y la cuenta de llaves abiertas en la palabra actual.
  const pila = [{ k: 'top', w: [], llaves: 0 }];
  const tope = () => pila[pila.length - 1];
  const enPalabra = () => tope().w.length > 0;
  for (let i = 0; i < n; i++) {
    const T = tope();
    const ch = s[i]; const nx = s[i + 1];

    // ── dentro de una construcción de palabra (`${…}`, `a(…)`): nada corta, salvo una sustitución ──
    if (enPalabra()) {
      const W = T.w;
      if (ch === '\\' && (nx === '\n' || i === n - 1)) { i++; continue; }          // continuación de línea (8.14 #13, #37)
      if (ch === '\\') { cur += s.slice(i, i + 2); i++; continue; }
      if (ch === "'" || ch === '"' || (ch === '$' && nx === "'")) { const f = finDeComillas(s, i); cur += s.slice(i, f); i = f - 1; continue; }
      if ((ch === '$' && nx === '(') || ch === '`') {
        // `finDeSustitucion` se para en el `$` (o en la comilla invertida), no en el `(`
        if (keep) { const f = finDeSustitucion(s, i); cur += s.slice(i, f); i = f - 1; continue; }
        if (ch === '`') { corte('('); pila.push({ k: 'bt', w: [], llaves: 0 }); continue; }
        corte('$('); i++; pila.push({ k: 'cmd', w: [], llaves: 0 }); continue;
      }
      if (ch === '$' && nx === '$') { cur += '$$'; i++; continue; }
      if (ch === '$' && nx === '{') { W.push('param'); cur += '${'; i++; continue; }
      // 🔴 dentro de `${…}` una `{` suelta NO anida: bash cierra en la primera `}` (`echo ${x:-{}; rm …` corre el rm; zsh da
      // error). Contarla dejaba el resto del comando pegado a la palabra (8.14 #15, #36)
      if (ch === '{' && W[W.length - 1] !== 'paren' && W[W.length - 1] !== 'param') { W.push('llave'); cur += ch; continue; }
      if (ch === '}' && W[W.length - 1] !== 'paren') { W.pop(); cur += ch; continue; }
      // un `(` de palabra anida sólo si cierra (`${x:-(}` no)
      if (ch === '(') { if (cierreDe(s, i) >= 0) W.push('paren'); cur += ch; continue; }
      if (ch === ')' && W[W.length - 1] === 'paren') { W.pop(); cur += ch; continue; }
      cur += ch;
      continue;
    }

    // ── patrones de un `case`: `a|b)` no es tubería ni subshell; no sale en ningún segmento ──
    if (T.k === 'case' && !cur.trim()) {
      if (/^esac(?=[\s;&|)]|$)/.test(s.slice(i, i + 5))) { pila.pop(); cur += ch; continue; }
      if (T.st === 'patron' && !/[\s;]/.test(ch)) {
        let j = ch === '(' ? i + 1 : i; let prof = 0;
        for (; j < n; j++) {
          const c = s[j];
          if (c === '\\') { j++; continue; }
          if (c === "'" || c === '"' || (c === '$' && s[j + 1] === "'")) { j = finDeComillas(s, j) - 1; continue; }
          if (c === '(') prof++;
          // (un `)` seguido de `#` no cierra el patrón: `(a)#x)` es un patrón de zsh, y en bash el resto no corre)
          else if (c === ')') { if (prof === 0 && s[j + 1] !== '#') break; if (prof > 0) prof--; }
        }
        if (j < n) { i = j; T.st = 'cuerpo'; continue; }
        // sin `)`: no es un patrón que el shell acepte; se lee como texto
      }
    }

    if (ch === '$' && nx === '$') { cur += '$$'; i++; continue; }                 // `$$` (el pid): su `'` no es `$'…'`
    if (ch === "'" || ch === '"' || (ch === '$' && nx === "'")) { const f = finDeComillas(s, i); cur += s.slice(i, f); i = f - 1; continue; }
    // un comentario `# …` (al principio de una palabra) va hasta el fin de la línea: sus comillas no cuentan.
    // 🔴 «Principio de una palabra» es lo que el partidor lleva, no el carácter crudo de antes: `a\ #` y `a\;#` son una sola
    // palabra, y mirar `s[i - 1]` tomaba el `#` como comentario y se tragaba el comando siguiente (8.14 #32)
    if (ch === '#' && (cur === '' || (/[ \t]$/.test(cur) && !isEscaped(cur, cur.length - 1)))) { while (i < n && s[i] !== '\n') i++; corte(';'); T.llaves = 0; continue; }
    // continuación de línea: el shell QUITA la barra y el salto y une la palabra (8.14 #13: con un espacio, un nombre
    // partido así le llegaba al freno como dos palabras). Una barra al final del texto entero es lo mismo (8.14 #37)
    if (ch === '\\' && (nx === '\n' || i === n - 1)) { i++; continue; }
    // 🔴 fuera de comillas `\x` es el carácter x: `\"` y `\'` NO abren comillas (story 8.14, AC 4)
    if (ch === '\\') { cur += s.slice(i, i + 2); i++; continue; }
    if (ch === '$' && nx === '(') {
      // 🔴 desde el `$`: con `i + 1` buscaba el cierre de lo que sigue al `(`, no encontraba ninguno y pegaba el resto del
      // comando en una sola palabra — `X=$(a); rm …` dejaba de cortar en `;` y en `&&` (story 8.14, measure-guard)
      if (keep) { const f = finDeSustitucion(s, i); cur += s.slice(i, f); i = f - 1; continue; }
      corte('$('); i++; pila.push({ k: 'cmd', w: [], llaves: 0 }); continue;
    }
    if (ch === '$' && nx === '{') { T.w.push('param'); cur += '${'; i++; continue; }   // ${VAR}, ${VAR:-x}: no separa
    if (ch === '`') {
      if (T.k === 'bt') { corte('('); pila.pop(); continue; }
      if (keep) { const f = finDeSustitucion(s, i); cur += s.slice(i, f); i = f - 1; continue; }
      corte('('); pila.push({ k: 'bt', w: [], llaves: 0 }); continue;
    }
    if (ch === ';' && T.k === 'case' && T.st === 'cuerpo' && (nx === ';' || nx === '&' || nx === '|')) {
      corte(';'); i++; if (s[i] === ';' && s[i + 1] === '&') i++;            // `;;`, `;&`, `;|`, `;;&`
      T.st = 'patron'; T.llaves = 0; continue;
    }
    if (ch === '&' && nx === '&') { corte('&&'); i++; T.llaves = 0; continue; }
    if (ch === '|' && nx === '&') { corte('|'); i++; T.llaves = 0; continue; }          // `|&`: pipe que además lleva stderr
    // `>` o `<` justo antes: es parte de una redirección (`2>&1`, `>&2`, `<&0`, `>|`), salvo que esté escapado (`x\>&` corta, 8.14 #32)
    const redirBefore = (s[i - 1] === '>' || s[i - 1] === '<') && !isEscaped(s, i - 1);
    if (ch === '&' && nx !== '>' && !redirBefore) { corte('&'); T.llaves = 0; continue; }   // `cmd &` (no `2>&1`, `>&2`, `<&0` ni `&>`)
    if (ch === '|' && s[i - 1] === '>' && redirBefore) { cur += ch; continue; }            // `>|`, `>>|`, `&>|`: pisar, no tubería
    if (ch === '|' && s[i - 1] === '&' && s[i - 2] === '>' && !isEscaped(s, i - 2)) { cur += ch; continue; }   // `>&|`, `>>&|` de zsh
    if (ch === '|' && nx === '|') { corte('||'); i++; T.llaves = 0; continue; }
    if (ch === '|') { corte('|'); T.llaves = 0; continue; }
    if (ch === ';' || ch === '\n') { corte(';'); T.llaves = 0; continue; }
    if (ch === '(') {
      const u = cur[cur.length - 1]; const u2 = cur[cur.length - 2];
      const procesal = u === '<' || u === '>' || (u === '=' && (u2 === undefined || /\s/.test(u2)));   // `<(…)`, `>(…)`, `=(…)` de zsh
      if (procesal && keep) { const f = finDeSustitucion(s, i - 1); cur += s.slice(i, f); i = f - 1; continue; }   // desde el `<`/`>`/`=`
      if (procesal) { corte('('); pila.push({ k: 'sub', w: [], llaves: 0, id: ++ids }); continue; }
      // `()` es definición de función sólo detrás de un NOMBRE: `a=()` es un arreglo vacío, no una función (8.14)
      FUNCION.lastIndex = i;
      const funcion = terminaEnNombre(cur) ? FUNCION.exec(s) : null;
      if (funcion) { corte('('); i += funcion[0].length - 1; corte(')'); finDeFuncion = i; continue; }   // `f()`, `f ()`: definición
      if (enPosicionDeComando(cur)) { corte('('); pila.push({ k: 'sub', w: [], llaves: 0, id: ++ids }); continue; }
      // paréntesis de PALABRA: `a(b|c)`, `x(N)`, `a=(x y)`, `@(a|b)` — sólo si cierra; si no, es un carácter
      if (cierreDe(s, i) >= 0) { T.w.push('paren'); cur += ch; continue; }
      cur += ch; continue;
    }
    if (ch === ')') {
      const adentro = conGrupos ? abiertos() : null;               // el segmento que cierra es de adentro
      if (T.k === 'cmd' || T.k === 'sub') pila.pop();
      corte(')', adentro); T.llaves = 0; continue;
    }
    if (ch === '{') {
      if (enPosicionDeComando(cur) && (nx === undefined || /\s/.test(nx))) {      // grupo `{ …; }`
        const deFuncion = finDeFuncion >= 0 && !s.slice(finDeFuncion + 1, i).trim();
        corte(')'); pila.push({ k: deFuncion ? 'funcion' : 'grupo', w: [], llaves: 0, id: ++ids }); continue;
      }
      T.llaves++; cur += ch; continue;                                       // llave de palabra
    }
    if (ch === '}') {
      if (T.llaves > 0) { T.llaves--; cur += ch; continue; }
      if (T.k === 'grupo' || T.k === 'funcion') { corte(')'); pila.pop(); continue; }   // cierre por profundidad, pegado o no
      cur += ch; continue;                                                   // `}` suelto: un carácter
    }
    if (/\s/.test(ch)) {
      T.llaves = 0; cur += ch;
      // (primero lo barato, mirado en el texto: que termine en ` in `. La expresión entera, o recortar `cur`, sobre una
      // tirada larga de blancos copia `cur` en cada blanco)
      if ((T.k !== 'case' || T.st === 'cuerpo') && s[i - 1] === 'n' && s[i - 2] === 'i' && /\s/.test(s[i - 3] || '') && ABRE_CASE.test(cur)) { corte(';'); pila.push({ k: 'case', st: 'patron', w: [], llaves: 0 }); }
      continue;
    }
    cur += ch;
  }
  corte('');
  // segmentos vacíos (dos separadores seguidos) se descartan, pero su separador se conserva en el anterior.
  // 🔴 Salvo una TUBERÍA: `ls x |⏎ xargs rm`, `ls x | { xargs rm; }` y `ls x | ( xargs rm )` siguen siendo tubería, y el
  // salto de línea, la apertura del grupo o de la subshell no le pisan el `|` al lector (8.14 #2: el freno vaciaba la
  // tubería antes de llegar al `xargs`). Contrato: el segmento que alimenta una tubería termina en `|` aunque entre él y
  // el comando siguiente haya saltos de línea, un `{` o un `(`. Lo mismo para el salto de línea detrás de `&&`, `||` o
  // `&`: no los vuelve `;` (`a &&⏎ b` sigue siendo «b si a anduvo»).
  const limpio = [];
  for (const seg of out) {
    const t = seg.texto.trim();
    if (t) limpio.push(seg.grupos ? { texto: t, sep: seg.sep, grupos: seg.grupos } : { texto: t, sep: seg.sep });
    else if (limpio.length && seg.sep) {
      const previo = limpio[limpio.length - 1];
      // con grupos, los separadores que se juntan en uno quedan anotados aparte (`R=/a & { …`: el `&` lo pisa la
      // apertura del grupo, y quien pregunta si algo corre aparte lo necesita)
      if (previo.grupos) {
        let vistos = SEPARATORS_SEEN.get(previo);
        if (!vistos) { vistos = [previo.sep]; SEPARATORS_SEEN.set(previo, vistos); }
        vistos.push(seg.sep);
      }
      const tuberia = previo.sep === '|' && (seg.sep === ';' || seg.sep === '(' || seg.sep === ')');
      if (!tuberia && !(seg.sep === ';' && ['&&', '||', '&'].includes(previo.sep))) previo.sep = seg.sep;
    }
  }
  return limpio;
}

/** @returns {{texto:string, sep:string}[]} cada segmento con el separador que lo SIGUE ('' al final) */
function segmentos(cmd, opciones) {
  return lex(sinHeredocs(cmd), opciones);
}

/** Lo que puede preceder al programa de verdad: variables, sudo/env/time…, `timeout N`, `then`/`do`… */
const PREFIJOS = /^(?:(?:[A-Za-z_][A-Za-z0-9_]*=(?:"[^"]*"|'[^']*'|\S*)\s+)|(?:sudo|env|time|nohup|command|exec|nice|builtin)\s+|timeout\s+\S+\s+|(?:then|do|else|elif|if|while|until|!)\s+)+/;

/**
 * tokens tipo shell: respeta comillas, saca las comillas del valor (`"acme-s"ql` → `acme-sql`).
 * Fuera de comillas `\x` queda como `\x` (quien llama des-escapa) y NO abre comillas ni parte en `\ `;
 * en dobles `\"` no las cierra; `$'…'` se decodifica (story 8.14, AC 4 y 7).
 */
function tokens(texto) {
  const t = []; let cur = ''; let q = null; let hubo = false;
  for (let i = 0; i < texto.length; i++) {
    const ch = texto[i];
    if (q === "'") { if (ch === "'") q = null; else cur += ch; continue; }
    if (q === '"') {
      if (ch === '\\' && i + 1 < texto.length && '"\\$`'.includes(texto[i + 1])) { cur += texto[++i]; continue; }
      if (ch === '"') q = null; else cur += ch;
      continue;
    }
    if (ch === '$' && texto[i + 1] === '$') { cur += '$$'; i++; continue; }
    if (ch === '$' && texto[i + 1] === "'") {
      const f = finDeComillas(texto, i);
      cur += cutAtNul(decodeAnsiC(texto.slice(i + 2, texto[f - 1] === "'" && f - 1 > i + 1 ? f - 1 : f)));
      hubo = true; i = f - 1; continue;
    }
    if (ch === '"' || ch === "'") { q = ch; hubo = true; continue; }
    if (ch === '\\' && (texto[i + 1] === '\n' || i + 1 >= texto.length)) { i++; continue; }   // continuación de línea (8.14 #13, #37)
    if (ch === '\\' && i + 1 < texto.length) { cur += ch + texto[++i]; continue; }
    if (/\s/.test(ch)) { if (cur || hubo) { t.push(cur); cur = ''; hubo = false; } continue; }
    cur += ch;
  }
  if (cur || hubo) t.push(cur);
  return t;
}

// ── 2. variables definidas en el propio comando ───────────────────────────────────────────────
const SIN_RESOLVER = '<<SIN-RESOLVER>>';   // marca interna: "acá había una variable que el comando no define"

/** `$VAR` / `${VAR}` con lo definido en el propio comando, y `~`. null si queda algo sin resolver. */
function expandir(token, vars) {
  let s = String(token).replace(/^["']|["']$/g, '');
  s = s.replace(/\$\{?([A-Za-z_][A-Za-z0-9_]*)\}?/g, (_, v) => (v in vars ? vars[v] : SIN_RESOLVER));
  if (s.includes(SIN_RESOLVER)) return null;
  return s.replace(/^~(?=\/|$)/, os.homedir());
}

/** Las asignaciones `NOMBRE=valor` del texto del comando, en orden (una puede usar la anterior). */
function variablesDelComando(texto) {
  const vars = {};
  // el valor sin comillas termina en ; & | ) — `D=.; git …` define D como `.`, no como `.;`
  const re = /(?:^|[;&|\n(]\s*)(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=("[^"]*"|'[^']*'|[^\s;&|)]*)/g;
  let m;
  while ((m = re.exec(texto))) { const v = expandir(m[2], vars); vars[m[1]] = v === null ? SIN_RESOLVER : v; }
  return vars;
}

// ── 3. palabras crudas y el comando simple (story 8.14) ───────────────────────────────────────

// el escape de un `$'…'` de bash (`decodeAnsiC`): el de bash 3.2 lee `\c\\` con una sola barra
const ESCAPE_DE_BASH = /\\(?:x\{([0-9A-Fa-f]*)\}?|x([0-9A-Fa-f]{1,2})|u([0-9A-Fa-f]{1,4})|U([0-9A-Fa-f]{1,8})|([0-7]{1,3})|c(\\\\|.)|([\s\S]))/g;
const ESCAPE_DE_BASH32 = /\\(?:x\{([0-9A-Fa-f]*)\}?|x([0-9A-Fa-f]{1,2})|u([0-9A-Fa-f]{1,4})|U([0-9A-Fa-f]{1,8})|([0-7]{1,3})|c(.)|([\s\S]))/g;
const SIMPLES_DE_ANSI = { n: '\n', t: '\t', r: '\r', a: '\x07', b: '\b', e: '\x1b', E: '\x1b', f: '\f', v: '\v', '\\': '\\', "'": "'", '"': '"', '?': '?' };

/**
 * El texto de un `$'…'` como lo deja bash (medido con /bin/bash 3.2): `\n`, `\t`, `\xHH`, `\x{HH}`, `\uHHHH`, `\NNN`
 * (octal), `\cX`, `\'` y `\\`. `\cX` toma el primer byte de X (`\cक` es el NUL, por el 0xE0 de su primer byte), y un
 * escape que no conoce queda con su barra (`\p` es `\p`). bash 4.4 y siguientes leen `\c\\` con las dos barras (su
 * código fuente), y bash 3.2 con una. `sinU`: como bash 3.2, que tampoco conoce `\u` ni `\U` (`decodeAnsiC32`).
 */
function decodeAnsiC(s, sinU = false) {
  return String(s).replace(sinU ? ESCAPE_DE_BASH32 : ESCAPE_DE_BASH,
    (m, llaves, x, u, U, oct, ctl, otro) => {
      if ((u || U) && sinU) return m;
      // (`\x{…}` se queda con su último byte, las dos últimas cifras: `\x{164}` es `d`)
      if (llaves !== undefined) return String.fromCharCode(parseInt(llaves.slice(-2), 16) || 0);
      if (x || u || U) { const n = parseInt(x || u || U, 16); return n <= 0x10ffff ? String.fromCodePoint(n) : ''; }
      if (oct) return String.fromCharCode(parseInt(oct, 8) & 0xff);
      if (ctl) return String.fromCharCode(Buffer.from(ctl)[0] & 0x1f);
      return Object.prototype.hasOwnProperty.call(SIMPLES_DE_ANSI, otro) ? SIMPLES_DE_ANSI[otro] : `\\${otro}`;
    });
}

/** `decodeAnsiC` como bash 3.2 (el /bin/bash de la Mac): `\u` y `\U` quedan tal cual (`$'\u0027'` es `\u0027`). */
const decodeAnsiC32 = (s) => decodeAnsiC(s, true);

/** Los escapes de `echo -e` y de `printf` (no los de `$'…'`): `\xHH`, `\NNN`, `\uHHHH`, `\cX`, `\n`, `\t`… */
function decodePrintfEscapes(s) {
  const SIMPLES = { a: '\x07', b: '\b', e: '\x1b', E: '\x1b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v', '\\': '\\', "'": "'", '"': '"', '?': '?' };
  let out = '';
  for (let i = 0; i < s.length; i++) {
    if (s[i] !== '\\' || i + 1 >= s.length) { out += s[i]; continue; }
    const c = s[++i];
    if (c in SIMPLES) { out += SIMPLES[c]; continue; }
    let m;
    if (c === 'x' && (m = /^[0-9a-fA-F]{1,2}/.exec(s.slice(i + 1)))) { out += String.fromCharCode(parseInt(m[0], 16)); i += m[0].length; continue; }
    if (c === 'u' && (m = /^[0-9a-fA-F]{1,4}/.exec(s.slice(i + 1)))) { out += String.fromCodePoint(parseInt(m[0], 16)); i += m[0].length; continue; }
    if (c === 'U' && (m = /^[0-9a-fA-F]{1,8}/.exec(s.slice(i + 1)))) {
      const cp = parseInt(m[0], 16); out += cp <= 0x10ffff ? String.fromCodePoint(cp) : ''; i += m[0].length; continue;
    }
    if (/[0-7]/.test(c)) { m = /^[0-7]{1,3}/.exec(s.slice(i)); out += String.fromCharCode(parseInt(m[0], 8) & 0xff); i += m[0].length - 1; continue; }
    if (c === 'c' && i + 1 < s.length) { out += String.fromCharCode(s[++i].toUpperCase().charCodeAt(0) ^ 0x40); continue; }
    out += '\\' + c;
  }
  return out;
}

/**
 * Un texto hasta su primer NUL (`\0`, `\x00`, `\000`, `\400`, `\c@`, `\u0000` en `$'…'`). Medido con /bin/bash 3.2 y
 * `zsh -f` 5.9, los dos cortan distinto:
 *   · bash corta sólo el pedazo `$'…'`, y lo que sigue en la palabra queda: `x$'a\0b'y` es `xay`.
 *   · zsh guarda el NUL, y al pasar la palabra a un programa o a una ruta la corta ENTERA ahí: `x$'a\0b'y` es `xa`, y
 *     `/$'\0'tmp/x` es `/`.
 * `expandWord` lleva las dos lecturas; `tokens` y el delimitador de heredoc, una sola: la de bash. echo -e y printf
 * NO cortan: imprimen el NUL y siguen.
 */
function cutAtNul(s) {
  const k = s.indexOf('\0');
  return k < 0 ? s : s.slice(0, k);
}

/**
 * El texto de un `$'…'` como lo deja zsh (medido con `zsh -f` 5.9): los escapes comunes como bash, pero uno que no conoce
 * deja la letra (`\p` es `p`, y `\c@` es `c@`). `\x`, `\u` y `\U` sin dígitos son el NUL. `\C` y `\M`, con guion o sin
 * él, quedan pendientes y se aplican al próximo carácter que sale, de una letra o de otro escape (`\C@` y `\C-\0` son
 * el NUL); lo que sale de un `\u` o un `\U` no los consume, y al final del texto se descartan.
 */
function decodeAnsiCZsh(s) {
  const simples = { a: '\x07', b: '\b', e: '\x1b', E: '\x1b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v', '\\': '\\', "'": "'", '"': '"', '?': '?' };
  const t = String(s);
  let out = '';
  let ctrl = false;
  let meta = false;
  const poner = (ch, letra = false) => {
    if (!ctrl && !meta) { out += ch; return; }
    // (van al primer byte: el de una letra de varios bytes en UTF-8, `\C-Ā` son 0x84 0x80; el control conserva el bit
    // alto, `\C-\x80` es 0x80 y no el NUL)
    const b = letra && ch.codePointAt(0) > 0x7f ? [...Buffer.from(ch, 'utf8')] : [ch.charCodeAt(0)];
    let n = b[0];
    if (ctrl) n = n === 0x3f ? 0x7f : (n & 0x80) | (n & 0x1f);
    if (meta) n = (n | 0x80) & 0xff;
    out += String.fromCharCode(n, ...b.slice(1));
    ctrl = meta = false;
  };
  for (let i = 0; i < t.length;) {
    if (t[i] !== '\\' || i + 1 >= t.length) { const ch = String.fromCodePoint(t.codePointAt(i)); poner(ch, true); i += ch.length; continue; }
    const c = t[i + 1];
    let k = i + 2;
    if (c === 'C' || c === 'M') { if (t[k] === '-') k++; if (c === 'C') ctrl = true; else meta = true; i = k; continue; }
    const hex = { x: /^[0-9a-fA-F]{0,2}/, u: /^[0-9a-fA-F]{0,4}/, U: /^[0-9a-fA-F]{0,8}/ }[c];
    if (hex) {
      const m = hex.exec(t.slice(k))[0];
      const cp = m ? parseInt(m, 16) : 0;
      const ch = cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
      if (c === 'x') poner(ch); else out += ch;
      i = k + m.length;
      continue;
    }
    if (/[0-7]/.test(c)) { const m = /^[0-7]{1,3}/.exec(t.slice(i + 1))[0]; poner(String.fromCharCode(parseInt(m, 8) & 0xff)); i = i + 1 + m.length; continue; }
    if (Object.prototype.hasOwnProperty.call(simples, c)) poner(simples[c]);
    else { const ch = String.fromCodePoint(t.codePointAt(i + 1)); poner(ch, true); k = i + 1 + ch.length; }
    i = k;
  }
  return out;
}

/**
 * Las palabras CRUDAS de un segmento (con sus comillas) y sus operadores de redirección, en orden.
 * Una palabra no se parte en `{`, `(`, `${…}`, `$(…)` ni en comillas; `<`, `>` y `&>` son operadores.
 * @returns {({type:'word', raw:string}|{type:'redir', op:string, fd:string|null})[]}
 */
function lexWords(texto) {
  const s = String(texto); const n = s.length;
  const out = [];
  let cur = ''; let empezada = false;
  const cerrar = () => { if (empezada) out.push({ type: 'word', raw: cur }); cur = ''; empezada = false; };
  for (let i = 0; i < n; i++) {
    const ch = s[i]; const nx = s[i + 1];
    if (/\s/.test(ch)) { cerrar(); continue; }
    if (ch === '\\' && (nx === '\n' || i === n - 1)) { i++; continue; }            // continuación de línea (8.14 #13, #37)
    if (ch === '\\') { cur += s.slice(i, i + 2); empezada = true; i++; continue; }
    if (ch === '$' && nx === '$') { cur += '$$'; empezada = true; i++; continue; }
    if (ch === "'" || ch === '"' || (ch === '$' && nx === "'")) { const f = finDeComillas(s, i); cur += s.slice(i, f); empezada = true; i = f - 1; continue; }
    if (ch === '`') { const f = finDeSustitucion(s, i); cur += s.slice(i, f); empezada = true; i = f - 1; continue; }
    if (ch === '$' && (nx === '(' || nx === '{')) {
      const k = cierreDe(s, i + 1); const f = k < 0 ? n : k + 1;
      cur += s.slice(i, f); empezada = true; i = f - 1; continue;
    }
    if ((ch === '<' || ch === '>') && nx === '(') {                         // `<(…)` / `>(…)`: una palabra
      const f = finDeSustitucion(s, i); cur += s.slice(i, f); empezada = true; i = f - 1; continue;   // desde el `<`/`>`
    }
    if (ch === '(') {                                                        // paréntesis de palabra, si cierra
      const k = cierreDe(s, i);
      if (k >= 0) { cur += s.slice(i, k + 1); empezada = true; i = k; continue; }
      cur += ch; empezada = true; continue;
    }
    // redirecciones: `N>`, `N>>`, `N>|`, `N<>`, `N<`, `N<<<`, `N>&M`, `&>`, `&>>`, `<<`
    if (ch === '<' || ch === '>' || (ch === '&' && nx === '>')) {
      let fd = null;
      // (`{fd}>x`: un descriptor con nombre que el shell elige)
      if (empezada && /^(?:\d+|\{[A-Za-z_]\w*\})$/.test(cur)) { fd = cur; cur = ''; empezada = false; } else cerrar();
      OPERADOR_REDIR.lastIndex = i;
      const m = OPERADOR_REDIR.exec(s);
      out.push({ type: 'redir', op: m[0], fd });
      i += m[0].length - 1; continue;
    }
    cur += ch; empezada = true;
  }
  cerrar();
  return out;
}

/** Las palabras crudas de un texto, sin los operadores (los operadores de redirección se descartan). */
function splitWords(texto) {
  return lexWords(texto).filter((x) => x.type === 'word').map((x) => x.raw);
}

const ASIGNACION = /^([A-Za-z_][A-Za-z0-9_]*)(\[[^\]]*\])?(\+?)=([\s\S]*)$/;
const DECLARA = new Set(['export', 'typeset', 'declare', 'local', 'readonly', 'integer', 'float']);
const RESERVADAS = new Set(['if', 'then', 'else', 'elif', 'do', 'while', 'until', '!', 'time']);
const ESCRIBE_A_ARCHIVO = new Set(['>', '>>', '>|', '&>', '&>>', '<>',
  '>!', '>>|', '>>!', '&>|', '&>!', '&>>|', '&>>!', '>>&', '>>&|', '>>&!', '>&|', '>&!']);

function leerAsignacion(raw, builtin) {
  const m = ASIGNACION.exec(raw);
  if (!m) return null;
  const valor = m[4];
  const arreglo = !m[2] && /^\([\s\S]*\)$/.test(valor) ? splitWords(valor.slice(1, -1)) : null;
  return { name: m[1], op: m[3] ? '+=' : '=', raw: valor, array: arreglo, element: !!m[2], builtin: builtin || null };
}

/**
 * Un comando simple (UN segmento de `segmentos()`): asignaciones de adelante (y las de
 * `export`/`typeset`/`declare`/`local`/`readonly`), palabras crudas y TODAS las redirecciones.
 * `redirections[].write`: escribe a un archivo (`>`, `>>`, `>|`, `N>…`, `&>`, `&>>`, `<>`, y `>&palabra`
 * que no es un descriptor). `dup`: `>&2`, `<&0`, `>&-` (no es un archivo). El destino de un `<<<` se
 * expande con `expandWord(target, ctx, { hereString: true })`: ni zsh ni bash le expanden llaves ni comodines.
 * `reserved`: las palabras reservadas de adelante (`do`, `then`, `while`…), que no son el programa.
 * @returns {{assignments:object[], words:string[], redirections:{op:string, fd:string|null, target:string|null, write:boolean, dup:boolean}[], reserved:string[]}}
 */
function parseSimpleCommand(texto) {
  const items = lexWords(texto);
  const assignments = []; const words = []; const redirections = []; const reserved = [];
  for (let k = 0; k < items.length; k++) {
    const it = items[k];
    if (it.type === 'redir') {
      const sig = items[k + 1];
      const target = sig && sig.type === 'word' ? sig.raw : null;
      if (target !== null) k++;
      const dup = (it.op === '>&' || it.op === '<&') && target !== null && /^(?:\d+|-)$/.test(target);
      const write = !dup && (ESCRIBE_A_ARCHIVO.has(it.op) || it.op === '>&');
      redirections.push({ op: it.op, fd: it.fd, target, write, dup });
      continue;
    }
    if (!words.length) {
      // `then`, `do`, `while`… no son parte del comando simple: el programa es lo que sigue
      if (!assignments.length && RESERVADAS.has(it.raw)) { reserved.push(it.raw); continue; }
      const a = leerAsignacion(it.raw);
      if (a) { assignments.push(a); continue; }
    } else if (DECLARA.has(words[0].replace(/^\\/, '')) && !/^[-+]/.test(it.raw)) {
      const a = leerAsignacion(it.raw, words[0]);
      if (a) { assignments.push(a); continue; }
    }
    words.push(it.raw);
  }
  return { assignments, words, redirections, reserved };
}

/** Los textos de las sustituciones (`$(…)`, comilla invertida, `<(…)`, `>(…)`) de una palabra o texto. */
function substitutions(texto) {
  const s = String(texto); const out = [];
  let dobles = false;                                       // en `"…"` la comilla simple es un carácter
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '\\') { i++; continue; }
    if (c === '$' && s[i + 1] === '$') { i++; continue; }
    if (c === '"') { dobles = !dobles; continue; }
    if (!dobles && (c === "'" || (c === '$' && s[i + 1] === "'"))) { i = finDeComillas(s, i) - 1; continue; }
    if (c === '`') { const f = finDeSustitucion(s, i); out.push(s.slice(i + 1, s[f - 1] === '`' ? f - 1 : f)); i = f - 1; continue; }
    // (en `"…"` sólo `$(…)`: `"<a>(b)</a>"` es texto, no una sustitución de proceso)
    if ((c === '$' || (!dobles && (c === '<' || c === '>'))) && s[i + 1] === '(') {
      const k = cierreDe(s, i + 1);
      out.push(s.slice(i + 2, k < 0 ? s.length : k)); i = k < 0 ? s.length : k; continue;
    }
  }
  return out;
}

// ── 4. el expansor (story 8.14) ──────────────────────────────────────────────────────────────
// Lo que devuelve `expandWord` son PATRONES: un `*`, `?`, `[` o `\` escapado con `\` es literal; uno sin
// escapar es comodín. Lo DESCONOCIDO (una variable que el comando no define, `$(…)`, `${X:-y}`…) es `*`.
const EXPANSION_LIMIT = 4096;
const DESCONOCIDO = '\u0001';        // marca interna: «acá hay algo que no sé» → `*`
const PARTIR = '\u0000';             // marca interna: bash parte acá (variable sin comillas con blancos)
const EXTENDIDO = '\u0002';          // marca interna: operador de glob extendido → el componente es `*`
// marca interna: un NUL de `$'…'` en la lectura zsh, que corta la palabra entera (T-1051). No es un carácter de control
// porque `$'\x01'`, `$'\x02'` y el NUL mismo los arma cualquiera, y el NUL ya es PARTIR. Como texto, también la puede
// escribir cualquiera: por eso una palabra con la marca se lee cortada Y entera, nunca sólo cortada. La marca viaja en el
// valor de una variable (`a=$'/\0'; rm ${a}tmp` es `/` en zsh) y corta donde se usa.
const ZSH_NUL_MARK = '<<NUL-DE-ZSH>>';
const escLit = (s) => String(s).replace(/[\\*?[\]~]/g, '\\$&');

/** El presupuesto GLOBAL de expansiones de un comando: se calcula antes de generar, nunca se materializa de más. */
class ExpansionBudget {
  constructor(limit = EXPANSION_LIMIT) { this.limit = limit; this.used = 0; this.exhausted = false; }
  get remaining() { return Math.max(0, this.limit - this.used); }
  take(n) {
    if (!(n <= this.limit - this.used)) { this.exhausted = true; return false; }
    this.used += n; return true;
  }
}

class Indecidible extends Error {}

const lit = (v) => ({ t: 'lit', v });
const alt = (alts) => ({ t: 'alt', alts });

/** zsh ∪ bash 3.2 para un rango `{a..b[..paso]}`; null si no es un rango que alguno de los dos acepte. */
function rango(contenido) {
  const zsh = []; const bash = []; let zshLit = null; let bashLit = `{${contenido}}`;
  const num = /^([-+]?\d+)\.\.([-+]?\d+)(?:\.\.([-+]?\d+))?$/.exec(contenido);
  const car = /^([^\\])\.\.([^\\])(?:\.\.([-+]?\d+))?$/.exec(contenido);
  const serie = (a, b, paso) => {                    // de a hacia b con |paso|, sin pasarse
    const p = Math.abs(paso) || 1; const r = [];
    const cuenta = Math.floor(Math.abs(b - a) / p) + 1;
    return { cuenta, gen: () => { for (let k = 0, v = a; k < cuenta; k++, v += (b >= a ? p : -p)) r.push(v); return r; } };
  };
  if (num) {
    const [, a, b, paso] = num;
    const A = parseInt(a, 10); const B = parseInt(b, 10);
    const zshOk = /^-?\d+$/.test(a) && /^-?\d+$/.test(b) && (paso === undefined || /^-?\d+$/.test(paso));
    if (zshOk && paso !== undefined && parseInt(paso, 10) === 0) zshLit = contenido;          // zsh: `1..3..0`
    else if (zshOk) {
      const ancho = /^-?0\d/.test(a) || /^-?0\d/.test(b) ? Math.max(a.length, b.length) : 0;
      const fmt = (v) => { if (!ancho) return String(v); const neg = v < 0; return (neg ? '-' : '') + String(Math.abs(v)).padStart(ancho - (neg ? 1 : 0), '0'); };
      const sr = serie(A, B, paso === undefined ? 1 : parseInt(paso, 10));
      zsh.push({ cuenta: sr.cuenta, gen: () => sr.gen().map(fmt) });
    }
    if (paso === undefined) {
      bashLit = null;
      // la misma lista que zsh (sin relleno, sin signo +): no se cuenta dos veces contra el presupuesto
      const igual = zsh.length && !/^-?0\d/.test(a) && !/^-?0\d/.test(b);
      if (!igual) { const sr = serie(A, B, 1); bash.push({ cuenta: sr.cuenta, gen: () => sr.gen().map(String) }); }
    }
  } else if (car && !(/\d/.test(car[1]) && /\d/.test(car[2]))) {
    const [, a, b, paso] = car;
    const A = a.codePointAt(0); const B = b.codePointAt(0);
    if (paso === undefined) {
      const sr = serie(A, B, 1);
      zsh.push({ cuenta: sr.cuenta, gen: () => sr.gen().map((c) => String.fromCodePoint(c)) });
      if (/[a-zA-Z]/.test(a) && /[a-zA-Z]/.test(b)) bashLit = null;     // bash da la misma lista que zsh
    } else zshLit = `{${contenido}}`;
  } else if (/^-?\d*\.\.-?\d*(?:\.\.-?\d*)?$/.test(contenido)) {
    zshLit = contenido;                                                         // zsh: `{1..}` → `1..`
  } else return null;
  if (!zsh.length && zshLit === null) zshLit = `{${contenido}}`;
  const partes = [...zsh, ...bash];
  const literales = [zshLit, bashLit].filter((x) => x !== null);
  const cuenta = partes.reduce((s0, p) => s0 + p.cuenta, 0) + literales.length;
  return { t: 'rango', cuenta, gen: () => [...partes.flatMap((p) => p.gen().map(escLit)), ...literales.map(escLit)] };
}

/** Parte `s` (el contenido de `{…}` o de `(…)`) en el separador `sep` de primer nivel. */
function partirPrimerNivel(s, sep) {
  const out = []; let ini = 0; let prof = 0;
  for (let j = 0; j < s.length; j++) {
    const c = s[j];
    if (c === '\\') { j++; continue; }
    if (c === '$' && s[j + 1] === '$') { j++; continue; }
    if (c === "'" || c === '"' || (c === '$' && s[j + 1] === "'")) { j = finDeComillas(s, j) - 1; continue; }
    if (c === '`') { j = finDeSustitucion(s, j) - 1; continue; }
    if (c === '{' || c === '(') prof++;
    else if (c === '}' || c === ')') prof--;
    else if (c === sep && prof === 0) { out.push(s.slice(ini, j)); ini = j + 1; }
  }
  out.push(s.slice(ini));
  return out;
}

const MAX_NESTING = 64;          // niveles de llaves o paréntesis anidados en una palabra (8.14 #26)
const MAX_FORKS = 6;         // llaves que zsh y bash leen distinto en una palabra: cada una lee el resto dos veces (#35)

/** ¿Hay un blanco fuera de comillas (y sin escapar) en `s`? */
function hasUnquotedBlank(s) {
  for (let j = 0; j < s.length; j++) {
    const c = s[j];
    if (c === '\\') { j++; continue; }
    if (c === "'" || c === '"' || (c === '$' && s[j + 1] === "'")) { j = finDeComillas(s, j) - 1; continue; }
    if (c === '`' || (c === '$' && s[j + 1] === '(')) { j = finDeSustitucion(s, j) - 1; continue; }
    if (/\s/.test(c)) return true;
  }
  return false;
}

/**
 * La palabra cruda → secuencia de nodos. `asignacion`: el valor de `X=…` (sin llaves, sin comodines,
 * sin alternancia: el shell no los expande ahí).
 */
function parsear(raw, ctx, asignacion, subst) {
  const s = String(raw); const n = s.length;
  const seq = [];
  // los valores guardados son patrones ya expandidos: su `~` es un carácter, no el HOME
  const guardado = (x) => (x === SIN_RESOLVER || x === null || x === undefined ? DESCONOCIDO : String(x).replace(/~/g, '\\~'));
  // 🔴 Un arreglo (o una variable) sin valores vale DESCONOCIDO, no «nada»: una alternativa vacía multiplica la palabra
  // entera por cero y el freno se quedaba sin nombres que juzgar (`a=(); rm …/x$a.json`; revisión de la tanda A, 8.14)
  const alMenosUno = (lista) => (lista.length ? lista : [DESCONOCIDO]);
  const valoresDe = (nombre, entreComillas) => {
    if (ctx.arrays && Object.prototype.hasOwnProperty.call(ctx.arrays, nombre)) return alMenosUno([].concat(ctx.arrays[nombre]).map(guardado));
    if (ctx.vars && Object.prototype.hasOwnProperty.call(ctx.vars, nombre)) {
      const v = ctx.vars[nombre];
      const lista = alMenosUno((Array.isArray(v) ? v : [v]).map(guardado));
      return entreComillas || asignacion ? lista : lista.map((x) => x.replace(/\s+/g, (m) => PARTIR + m));
    }
    if (ctx.env && Object.prototype.hasOwnProperty.call(ctx.env, nombre)) return [escLit(ctx.env[nombre])];
    return null;
  };
  const variable = (nombre, entreComillas) => {
    const v = valoresDe(nombre, entreComillas);
    return v === null ? lit(DESCONOCIDO) : alt(v.map((x) => [lit(x)]));
  };
  // `$…` desde s[i] (s[i] === '$'); devuelve el índice siguiente
  const dolar = (i, entreComillas, dst) => {
    const nx = s[i + 1];
    if (nx === "'" && !entreComillas) {
      const f = finDeComillas(s, i);
      if (s[f - 1] !== "'" || f - 1 <= i + 1) throw new Indecidible('una comilla $\'…\' sin cerrar');
      // bash y zsh leen distinto los escapes que no conocen: las dos lecturas (8.14 #34)
      const inner = s.slice(i + 2, f - 1);
      // el NUL: bash corta acá el pedazo; zsh lo deja y corta la palabra entera al final (`expandWord`)
      const bash = cutAtNul(decodeAnsiC(inner)); const zsh = decodeAnsiCZsh(inner).replace(/\0/g, ZSH_NUL_MARK);
      dst.push(bash === zsh ? lit(escLit(bash)) : alt([[lit(escLit(bash))], [lit(escLit(zsh))]])); return f;
    }
    if (nx === '"' && !entreComillas) {
      const adentro = []; const f = dobles(i + 1, adentro);
      dst.push(alt([adentro, [lit('$'), ...adentro]]));                      // bash: texto · zsh: `$` + texto
      return f;
    }
    if (nx === '(') {
      const k = cierreDe(s, i + 1);
      if (k < 0) throw new Indecidible('una sustitución $( sin cerrar');
      subst.push(s.slice(i + 2, k));
      dst.push(lit(DESCONOCIDO)); return k + 1;
    }
    if (nx === '{') {
      const k = cierreDe(s, i + 1);
      if (k < 0) throw new Indecidible('una variable ${ sin cerrar');
      const c = s.slice(i + 2, k);
      let m;
      if (/^[A-Za-z_]\w*$/.test(c)) dst.push(variable(c, entreComillas));
      else if ((m = /^([A-Za-z_]\w*)\[[^\]]*\]$/.exec(c)) && ctx.arrays && Object.prototype.hasOwnProperty.call(ctx.arrays, m[1])) dst.push(variable(m[1], entreComillas));
      else dst.push(lit(DESCONOCIDO));                                        // operador, bandera, especial
      return k + 1;
    }
    NOMBRE_VAR.lastIndex = i + 1;
    let m = NOMBRE_VAR.exec(s);
    if (m) {
      const nombre = m[0]; let j = i + 1 + nombre.length;
      if (s[j] === '[' && ctx.arrays && Object.prototype.hasOwnProperty.call(ctx.arrays, nombre)) {
        const k = s.indexOf(']', j); if (k > 0) j = k + 1;                    // `$a[2]` de zsh: la unión
      }
      MODIFICADOR_Y.lastIndex = j;
      if (MODIFICADOR_Y.test(s)) {
        // modificador de zsh (`$X:l`, `$X:s/a/b/`, `$X:h`…): la carpeta del valor + `*`, o `*` si no se sabe
        while ((MODIFICADOR_Y.lastIndex = j, m = MODIFICADOR_Y.exec(s))) {
          const letra = m[0].slice(-1); j += m[0].length;
          if (letra === 's') { const d = s[j]; let cuenta = 0; j++; while (j < n && cuenta < 2) { if (s[j] === d) cuenta++; j++; } }
        }
        const v = valoresDe(nombre, true);
        if (v === null) dst.push(lit(DESCONOCIDO));
        else dst.push(alt(v.map((x) => { const k2 = x.lastIndexOf('/'); return [lit(k2 >= 0 ? x.slice(0, k2 + 1) + DESCONOCIDO : DESCONOCIDO)]; })));
        return j;
      }
      dst.push(variable(nombre, entreComillas)); return j;
    }
    if (nx !== undefined && /[0-9@*#?$!-]/.test(nx)) { dst.push(lit(DESCONOCIDO)); return i + 2; }   // `$1`, `$@`, `$?`…
    dst.push(lit('$')); return i + 1;
  };
  // `"…"` desde s[i] (s[i] === '"'); devuelve el índice siguiente
  // Los caracteres comunes seguidos se escapan juntos y van en un solo literal: uno por carácter corría la expresión de
  // escLit y armaba un nodo por cada uno, y un texto largo entre comillas volvía lento al freno. Lo que se genera es igual.
  const dobles = (i, dst) => {
    let j = i + 1; let desde = j;
    const volcar = (hasta) => { if (hasta > desde) dst.push(lit(escLit(s.slice(desde, hasta)))); };
    for (; j < n; j++) {
      const c = s[j];
      if (c !== '"' && c !== '\\' && c !== '$' && c !== '`') continue;
      volcar(j);
      if (c === '"') return j + 1;
      if (c === '\\' && j + 1 < n) {
        if ('$`"\\\n'.includes(s[j + 1])) { if (s[j + 1] !== '\n') dst.push(lit(escLit(s[j + 1]))); j++; }
        else dst.push(lit('\\\\'));
      } else if (c === '\\') dst.push(lit(escLit(c)));
      else if (c === '$') j = dolar(j, true, dst) - 1;
      else {
        const f = finDeSustitucion(s, j);
        if (s[f - 1] !== '`' || f - 1 === j) throw new Indecidible('una comilla invertida sin cerrar');
        subst.push(s.slice(j + 1, f - 1)); dst.push(lit(DESCONOCIDO)); j = f - 1;
      }
      desde = j + 1;
    }
    throw new Indecidible('una comilla doble sin cerrar');
  };
  // la palabra (o un pedazo de ella) desde i hasta fin
  // 🔴 la profundidad tiene tope: llaves o paréntesis anidados a 1.500 niveles (unos 6 KB) desbordaban la pila, y la
  // excepción salía del expansor como una falla cualquiera (8.14 #26). Ningún nombre de verdad anida tanto: es indecidible.
  let nesting = 0; let forks = 0;
  // lo recorrido buscando el cierre de una clase en este texto crudo (ver cierreDeClase)
  const cierresCrudos = { memo: new Map(), sinCierre: {} };
  const cierresCrudosZsh = { memo: new Map(), sinCierre: {} };
  const cierresCrudosLlanos = { memo: new Map(), sinCierre: {} };
  // desde s[j]: el último índice de lo que saltea (escape, comillas, sustitución, `${…}`), o -1 si s[j] no abre nada
  const skipQuoted = (j) => {
    const c = s[j];
    if (c === '\\') return j + 1;
    if (c === "'" || c === '"' || (c === '$' && s[j + 1] === "'")) return finDeComillas(s, j) - 1;
    if (c === '`' || (c === '$' && s[j + 1] === '(')) return finDeSustitucion(s, j) - 1;
    if (c === '$' && s[j + 1] === '{') { const k = cierreDe(s, j + 1); return k < 0 ? s.length : k; }
    return -1;
  };
  // lo que empieza en j y no cierra una clase, sólo si cierra: una construcción sin cerrar no se salta (se tragaría el
  // resto de la palabra, con la ruta que sigue)
  const saltarCerrado = (j) => {
    const sj = skipQuoted(j);
    if (sj < 0) return -1;
    const c = s[j];
    if (c === '\\') return sj;
    const esperado = c === '$' ? ({ '(': ')', '{': '}', "'": "'" })[s[j + 1]] : c;
    return sj > j && sj < s.length && s[sj] === esperado ? sj : -1;
  };
  // desde la `{` en s[i]: dónde la cierra bash (una `}` de primer nivel después de una coma de primer nivel), o -1, sin
  // recorrer la palabra por cada llave. 🔴 Recorrer hasta el final por cada `{` crecía con el cuadrado del largo: 8 mil
  // `{x}` tardaban más de un segundo (T-1058). Desde cualquier posición el recorrido sigue el mismo camino (lo que
  // `skipQuoted` saltea, y después la siguiente), así que cada posición del camino guarda, calculadas una sola vez para
  // toda la palabra, dos respuestas:
  // - `cierra[j]`: desde j, con nivel 0, la primera `}` que bajaría del nivel 0 (la que cierra una `{` abierta antes de j);
  // - `coma[j]`: desde j, con nivel 0, la primera coma de primer nivel (una `}` sin pareja no baja de nivel; una `{` salta
  //   hasta la `}` que la cierra).
  // El cierre a lo bash de la `{` en i es la `}` que baja del nivel de la primera coma: `cierra[coma[i + 1]]`, si las dos
  // caen antes de `fin`: la misma respuesta que daba el recorrido desde i + 1 hasta `fin`. Sólo se calculan las posiciones
  // por las que pasa un recorrido pedido: llamar a `skipQuoted` en todas, también adentro de comillas, volvía a crecer con
  // el cuadrado del largo con miles de `\"` dentro de unas comillas (revisión de T-1058).
  let comasHasta = null;                                                     // comasHasta[j]: las comas de s antes de j
  const hayComaEntre = (i, k) => {
    if (!comasHasta) { comasHasta = new Int32Array(n + 1); for (let j = 0; j < n; j++) comasHasta[j + 1] = comasHasta[j] + (s[j] === ',' ? 1 : 0); }
    return comasHasta[k] - comasHasta[i + 1] > 0;
  };
  let braceIndex = null;
  const bashBraceClose = (i, fin) => {
    if (!braceIndex) braceIndex = { hecho: new Uint8Array(n + 1), cierra: new Int32Array(n + 1).fill(-1), coma: new Int32Array(n + 1).fill(-1), sigue: new Int32Array(n + 1) };
    const { hecho, cierra, coma, sigue } = braceIndex;
    hecho[n] = 1;
    // el camino desde i + 1 hasta la primera posición ya calculada, y después de atrás para adelante: lo que pide cada
    // posición (la siguiente, y después de la `}` que cierra una `{`) está más adelante en el mismo camino
    const camino = [];
    for (let j = i + 1; !hecho[j]; ) {
      const sj = skipQuoted(j);
      sigue[j] = sj >= 0 ? Math.min(sj + 1, n) : j + 1;                     // `{`, `}` y la coma nunca se saltean
      camino.push(j); j = sigue[j];
    }
    for (let x = camino.length - 1; x >= 0; x--) {
      const j = camino[x]; const sj = sigue[j];
      const c = sj === j + 1 ? s[j] : '';
      if (c === '}') { cierra[j] = j; coma[j] = coma[sj]; }
      else if (c === ',') { cierra[j] = cierra[sj]; coma[j] = j; }
      else if (c === '{') {
        const k = cierra[sj];                                                  // la `}` que la cierra
        cierra[j] = k < 0 ? -1 : cierra[k + 1]; coma[j] = k < 0 ? -1 : coma[k + 1];
      } else { cierra[j] = cierra[sj]; coma[j] = coma[sj]; }
      hecho[j] = 1;
    }
    const c = coma[i + 1];
    if (c < 0 || c >= fin) return -1;
    const k = cierra[c];
    return k >= 0 && k < fin ? k : -1;
  };
  // las alternativas de bash entre `ini` y `fin`: comas de primer nivel, donde una `}` sin pareja no baja de nivel
  const splitBashAlternatives = (ini, fin) => {
    const out = []; let a = ini; let nivel = 0;
    for (let j = ini; j < fin; j++) {
      const sj = skipQuoted(j); if (sj >= 0) { j = sj; continue; }
      const c = s[j];
      if (c === '{') nivel++;
      else if (c === '}') { if (nivel > 0) nivel--; }
      else if (c === ',' && nivel === 0) { out.push([a, j]); a = j + 1; }
    }
    out.push([a, fin]);
    return out;
  };
  const secuencia = (ini, fin, dst) => {
    if (++nesting > MAX_NESTING) throw new Indecidible('llaves o paréntesis anidados de más');
    try { return flatSequence(ini, fin, dst); } finally { nesting--; }
  };
  const flatSequence = (ini, fin, dst) => {
    for (let i = ini; i < fin; i++) {
      const c = s[i];
      // la continuación de línea (y la barra al final de la palabra, que sólo queda así al final del texto) se quitan (8.14 #13, #37)
      if (c === '\\' && (s[i + 1] === '\n' || i + 1 >= n)) { i++; continue; }
      if (c === '\\') { if (i + 1 < fin) { dst.push(lit(escLit(s[i + 1]))); i++; } else dst.push(lit('\\\\')); continue; }
      if (c === "'") {
        const k = s.indexOf("'", i + 1);
        if (k < 0 || k >= fin) throw new Indecidible('una comilla simple sin cerrar');
        dst.push(lit(escLit(s.slice(i + 1, k)))); i = k; continue;
      }
      if (c === '"') { i = dobles(i, dst) - 1; continue; }
      if (c === '$') { i = dolar(i, false, dst) - 1; continue; }
      if (c === '`') {
        const f = finDeSustitucion(s, i);
        if (s[f - 1] !== '`' || f - 1 === i) throw new Indecidible('una comilla invertida sin cerrar');
        subst.push(s.slice(i + 1, f - 1)); dst.push(lit(DESCONOCIDO)); i = f - 1; continue;
      }
      // `<(…)`, `>(…)` y el `=(…)` de zsh al principio: una sustitución de proceso (el shell pone ahí un `/dev/fd/N`); su
      // texto se juzga aparte, como el de `$(…)`. No es un paréntesis de palabra (8.14 #39: con blancos sería indecidible)
      if ((c === '<' || c === '>' || (c === '=' && i === 0)) && s[i + 1] === '(' && !asignacion) {
        const k = cierreDe(s, i + 1);
        if (k >= 0 && k < fin) { subst.push(s.slice(i + 2, k)); dst.push(lit(DESCONOCIDO)); i = k; continue; }
      }
      // `~` al principio de la palabra (o de una alternativa de llaves: bash expande la tilde después) es el HOME
      if (c === '~' && i === ini) { dst.push(lit('~')); continue; }
      if (asignacion) { dst.push(lit(asignacion !== 'literal' && (c === '*' || c === '?' || c === '[' || c === ']') ? c : escLit(c))); continue; }
      if (c === '{') {
        const k = cierreDe(s, i);
        if (k >= 0 && k < fin) {
          const contenido = s.slice(i + 1, k);
          // sin ninguna coma entre las dos llaves no hay alternativas: no hace falta partir (llaves anidadas a miles de
          // niveles partían el contenido entero en cada nivel, T-1058)
          const partes = hayComaEntre(i, k) ? partirPrimerNivel(contenido, ',') : [contenido];
          if (partes.length >= 2) {
            let off = i + 1; const alts = [];
            for (const p of partes) { const sub = []; secuencia(off, off + p.length, sub); alts.push(sub); off += p.length + 1; }
            dst.push(alt(alts)); i = k; continue;
          }
          // `rango` descarta en el primer carácter lo que no es un rango; mirar antes las comillas recorría el contenido entero
          const r0 = rango(contenido); const r = r0 && !/["'$`\\]/.test(contenido) ? r0 : null;
          if (r) { dst.push(r); i = k; continue; }
        }
        // 🔴 bash 3.2 no cierra una llave en una `}` sin coma ni rango: sigue hasta la próxima `}` después de una coma
        // (`{x},y}` → `x}` y `y`; zsh lo deja literal). Las dos lecturas: el resto de la palabra se lee dos veces (8.14 #35)
        const kb = bashBraceClose(i, fin);
        if (kb >= 0) {
          if (++forks > MAX_FORKS) throw new Indecidible('demasiadas llaves que zsh y bash leen distinto');
          const zshReading = [lit('{')]; secuencia(i + 1, fin, zshReading);
          const bashReading = [alt(splitBashAlternatives(i + 1, kb).map(([a, b]) => secuencia(a, b, [])))]; secuencia(kb + 1, fin, bashReading);
          dst.push(alt([zshReading, bashReading])); i = fin; continue;
        }
        dst.push(lit('{')); continue;                                        // `{x}`, `{}`, `{` sin cerrar: literal
      }
      if (c === '(') {
        const k = cierreDe(s, i);
        if (k < 0 || k >= fin) throw new Indecidible('un paréntesis sin cerrar');
        const contenido = s.slice(i + 1, k);
        const previo = s[i - 1];
        const escapadoPrevio = i >= 2 && s[i - 2] === '\\';
        if (i > ini && /[@+!*?]/.test(previo) && !escapadoPrevio) { dst.push(lit(EXTENDIDO)); i = k; continue; }   // `@(…)` de ksh
        if (contenido.startsWith('#')) { dst.push(lit(EXTENDIDO)); i = k; continue; }                              // `(#i)`, `(#q…)`
        // un paréntesis con blancos sin comillas no es un patrón ni un calificador: es un comando que el partidor no separó
        // (`(rm -f …)` entero como palabra). Tirarlo dejaba la palabra en «nada»; es indecidible (8.14 #39)
        if (hasUnquotedBlank(contenido)) throw new Indecidible('un paréntesis con blancos');
        if (k === n - 1 && fin === n && i > ini && !partirPrimerNivel(contenido, '|').slice(1).length) { i = k; continue; } // calificador final `(N)`
        let off = i + 1; const alts = [];
        for (const p of partirPrimerNivel(contenido, '|')) { const sub = []; secuencia(off, off + p.length, sub); alts.push(sub); off += p.length + 1; }
        dst.push(alt(alts)); i = k; continue;
      }
      if (c === ')' || c === '|') throw new Indecidible(`un «${c}» suelto`);
      if (c === '*') { while (s[i + 1] === '*' && i + 1 < fin) i++; dst.push(lit('*')); continue; }   // `**` = `*`
      if (c === '?') { dst.push(lit('?')); continue; }
      if (c === '[') {
        // en el texto crudo, un `]` entre comillas o dentro de una expansión no cierra la clase
        let k0 = i + 1; if (s[k0] === '!' || s[k0] === '^') k0++; if (s[k0] === ']') k0++;
        const cierre = cierreDeClase(s, k0, saltarCerrado, cierresCrudos);
        // zsh no lee `[.x.]` ni `[=x=]`: para él la clase cierra en el primer `]` (`[p[.]roduction` casa con production),
        // y bash salta hasta el `.]`. Si cierran distinto, las dos lecturas, cada una hasta el cierre más lejano
        const llano = cierreDeClase(s, k0, saltarCerrado, cierresCrudosLlanos, false, true);
        const vale = (x) => x > 0 && x < fin;
        // el `.]` se busca en el texto crudo: si entre los dos cierres hay una expansión, comillas o un escape, puede caer
        // adentro de ellos (`${x+.]}`), y esa lectura no vale: queda la del `[` como letra
        const lejos = vale(cierre) && cierre > llano && /[$`'"\\]/.test(s.slice(llano + 1, cierre + 1)) ? -1 : cierre;
        if (vale(llano) && llano !== lejos) {
          if (++forks > MAX_FORKS) throw new Indecidible('demasiadas clases que zsh y bash leen distinto');
          const hasta = vale(lejos) ? Math.max(lejos, llano) : llano;
          // lo de adentro se recorre igual que abajo, para anotar sus sustituciones
          const clase = (x) => {
            const d = s.slice(i + 1, x);
            if (/[$`]/.test(d)) { try { secuencia(i + 1, x, []); } catch (e) { if (!(e instanceof Indecidible)) throw e; } }
            return lit(/\\|\[[:=.]|[$`'"]/.test(d) ? '?' : s.slice(i, x + 1));
          };
          const lecturas = [];
          for (const x of [llano, lejos]) {
            const una = [];
            try {
              if (vale(x)) { una.push(clase(x)); if (x < hasta) secuencia(x + 1, hasta + 1, una); } else { una.push(lit('\\[')); secuencia(i + 1, hasta + 1, una); }
              lecturas.push(una);
            } catch (e) { if (!(e instanceof Indecidible)) throw e; }
          }
          if (!lecturas.length) throw new Indecidible('una clase que no se lee');
          if (lecturas.length === 1) dst.push(...lecturas[0]); else dst.push(alt(lecturas));
          i = hasta; continue;
        }
        if (cierre > 0 && cierre < fin) {
          const dentro = s.slice(i + 1, cierre);
          // con un escape, una clase de POSIX, una expansión o comillas (`[\!p]`, `[[:alpha:]]`, `[$X]`, `["p"]`), cualquier
          // letra: sacarle el escape cambia lo que significa (`[\!p]` pasa a negar), el valor de la expansión no se lee, y el
          // lado seguro es casar de más. Lo de adentro se recorre igual, para anotar sus sustituciones
          if (/[$`]/.test(dentro)) { try { secuencia(i + 1, cierre, []); } catch (e) { if (!(e instanceof Indecidible)) throw e; } }
          dst.push(lit(/\\|\[[:=.]|[$`'"]/.test(dentro) ? '?' : s.slice(i, cierre + 1))); i = cierre; continue;
        }
        // zsh cierra la clase aunque tenga una barra adentro (`.tyco[n/]` es `.tycon`); bash no (el `[` es una letra).
        // Las dos lecturas: la de bash sigue letra por letra hasta ese cierre, la de zsh es cualquier letra
        const cierreZsh = cierre > 0 ? -1 : cierreDeClase(s, k0, saltarCerrado, cierresCrudosZsh, true);
        if (cierreZsh > 0 && cierreZsh < fin) {
          // cada clase así lee el resto dos veces: como con las llaves, pasado el tope la palabra no se lee
          if (++forks > MAX_FORKS) throw new Indecidible('demasiadas clases que zsh y bash leen distinto');
          // si la lectura de bash del tramo sale ilegible, queda la de zsh: la de bash tiene el `[` como letra
          const deBash = [lit('\\[')];
          let bashSeLee = true;
          try { secuencia(i + 1, cierreZsh + 1, deBash); } catch (e) { if (!(e instanceof Indecidible)) throw e; bashSeLee = false; }
          dst.push(bashSeLee ? alt([deBash, [lit('?')]]) : lit('?')); i = cierreZsh; continue;
        }
        dst.push(lit('\\[')); continue;
      }
      if (c === '^' || c === '#' || c === '~') { dst.push(lit(EXTENDIDO)); continue; }   // glob extendido de zsh
      dst.push(lit(escLit(c)));
    }
    return dst;
  };
  return secuencia(0, n, seq);
}

function contar(seq) {
  let total = 1;
  for (const nodo of seq) {
    if (nodo.t === 'alt') total *= nodo.alts.reduce((s0, a) => s0 + contar(a), 0);
    else if (nodo.t === 'rango') total *= nodo.cuenta;
    if (!(total <= Number.MAX_SAFE_INTEGER)) return Infinity;
  }
  return total;
}

function generar(seq, vencido) {
  let res = [''];
  for (const nodo of seq) {
    let vals;
    if (nodo.t === 'lit') vals = [nodo.v];
    else if (nodo.t === 'rango') vals = nodo.gen();
    else vals = nodo.alts.flatMap((a) => generar(a, vencido));
    const nuevo = [];
    for (const r of res) for (const v of vals) nuevo.push(r + v);
    res = nuevo;
    if (vencido && vencido()) throw new Indecidible('el reloj');
  }
  return res;
}

/**
 * La lectura gruesa (presupuesto agotado o reloj vencido): cada rango vale `*`, y cada lista vale `*` MÁS sus alternativas
 * que cruzan una `/`, leídas gruesas a su vez. 🔴 Un `*` no cruza `/`: con sólo `*`, `~/casa/{.estado/x.json,
 * {1..5000}}` quedaba en `~/casa/*` y el nombre entero desaparecía (8.14 #11, AC 15). Con tope: pasado `COARSE_LIMIT`,
 * null, y quien llama suma la palabra cruda como patrón.
 */
const COARSE_LIMIT = 256;
function coarseReadings(seq) {
  let res = [''];
  for (const nodo of seq) {
    let vals;
    if (nodo.t === 'lit') vals = [nodo.v];
    else if (nodo.t === 'rango') vals = [DESCONOCIDO];
    else {
      const withSlash = new Set(); let withoutSlash = false;
      for (const a of nodo.alts) {
        const sub = coarseReadings(a);
        if (sub === null) return null;
        for (const x of sub) { if (x.includes('/')) withSlash.add(x); else withoutSlash = true; }
        if (withSlash.size > COARSE_LIMIT) return null;
      }
      vals = [...(withoutSlash ? [DESCONOCIDO] : []), ...withSlash];
    }
    if (res.length * vals.length > COARSE_LIMIT) return null;
    const nuevo = [];
    for (const r of res) for (const v of vals) nuevo.push(r + v);
    res = nuevo;
  }
  return res;
}
/** La palabra cruda con todo lo raro como comodín: lo que vale cuando no se la puede leer (o la lectura gruesa no entra). */
const rawAsPattern = (raw) => String(raw).replace(/[\\*?[\]]/g, '').replace(/[(){}|'"`$]/g, '*').replace(/\*+/g, '*') || '*';
function grueso(seq, raw) {
  const g = coarseReadings(seq);
  return g === null ? [seq.map((nodo) => (nodo.t === 'lit' ? nodo.v : DESCONOCIDO)).join(''), rawAsPattern(raw)] : g;
}

/** Del patrón interno al patrón final: `~` → HOME, glob extendido → componente `*`, marcas → `*`, escapes de lo que no es comodín fuera. */
function terminar(p, home) {
  let s = p;
  if (s.includes(EXTENDIDO)) {
    s = s.split('/').map((comp) => (comp.includes(EXTENDIDO) ? '*' : comp)).join('/');
  }
  if (s.startsWith('~')) {
    const m = /^~([^/]*)/.exec(s);
    s = (m[1] === '' ? escLit(home) : DESCONOCIDO) + s.slice(m[0].length);
  }
  let out = ''; let desconocido = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '\\' && i + 1 < s.length) { const d = s[++i]; out += '\\*?[]'.includes(d) ? '\\' + d : d; continue; }
    if (c === DESCONOCIDO) { out += '*'; desconocido = true; continue; }
    out += c;
  }
  return { patron: out, desconocido };
}

/**
 * Expande UNA palabra cruda como lo harían zsh y bash 3.2 (la unión).
 * @param {string} raw la palabra con sus comillas, tal como sale de `splitWords`/`parseSimpleCommand`
 * @param {object} [ctx] `{ vars, arrays, env, home, budget, expired, shellOptionsChanged }` —
 *   `vars`: nombre → patrón o lista de patrones (lo que el propio comando definió; `applyAssignments`
 *   lo arma); `arrays`: nombre → lista de patrones; `env`: nombre → texto literal que quien llama sabe;
 *   `budget`: un `ExpansionBudget` compartido por todo el comando; `expired`: el reloj del freno.
 * @param {object} [opts] `{ assignment: true }` para el valor de `X=…` (sin llaves ni alternancia; un comodín
 *   sin comillas queda comodín, porque bash lo expande al USAR la variable) · `{ hereString: true }` para el
 *   destino de `<<<` (ni llaves ni comodines: `<<< a{b,c}` y `<<< x*` llegan tal cual, en zsh y en bash)
 * @returns {{patterns:string[], unknown:boolean, glob:boolean, undecidable:boolean, exhausted:boolean, reason:string|null, substitutions:string[], unknownReadings?:string[]}}
 *   `unknownReadings`, sólo con algo desconocido: las lecturas con lo desconocido vacío y terminado en barra
 */
// El salto de lo que no es una letra suelta del texto crudo desde `s[j]`: un escape, comillas, `$(…)`, `${…}` o la comilla
// invertida. Devuelve el índice de su última letra, o -1 si en `s[j]` no empieza nada de eso.
function saltoCrudo(s, j) {
  const c = s[j];
  if (c === '\\') return j + 1;
  if (c === "'" || c === '"' || (c === '$' && s[j + 1] === "'")) return finDeComillas(s, j) - 1;
  if (c === '`' || (c === '$' && s[j + 1] === '(')) return finDeSustitucion(s, j) - 1;
  if (c === '$' && s[j + 1] === '{') { const k = cierreDe(s, j + 1); return k < 0 ? s.length - 1 : k; }
  return -1;
}

// El shell expande las llaves ANTES de leer los corchetes: en `.tyco[n{a],b]}` la clase cierra distinto en cada
// alternativa (`.tyco[na]`, `.tyco[nb]`), y en `.tyco{[n,y}]` una alternativa arma la clase `[n]`. Leída de izquierda
// a derecha, la clase cierra en otro lado. Con una `{` y un `[` sin comillas en la palabra, devuelve la posición del
// primero de los dos; si no, -1.
function llaveEnClase(s) {
  let corchete = -1; let llave = -1;
  for (let j = 0; j < s.length; j++) {
    const sj = saltoCrudo(s, j);
    if (sj >= 0) { j = sj; continue; }
    if (s[j] === '[' && corchete < 0) corchete = j;
    else if (s[j] === '{' && llave < 0) llave = j;
    if (corchete >= 0 && llave >= 0) return Math.min(corchete, llave);
  }
  return -1;
}

const TOPE_LLAVES_TEXTO = 64;    // palabras que salen de expandir las llaves como texto
const TOPE_GRUPOS_TEXTO = 128;   // grupos de llaves recorridos para expandirlas
const TOPE_LETRAS_TEXTO = 1 << 19; // letras de todos los textos armados al expandirlas: cada uno se lee entero
// Las llaves de `s` expandidas como texto, como hace el shell antes de leer la palabra: una lista con comas o un rango.
// Un valor de un rango entra escapado letra por letra, para que no se vuelva a leer. Devuelve null si pasa los topes o
// si hay una llave que bash 3.2 cierra distinto (`{x},y}`): esa palabra no se puede leer.
function expandirLlavesTexto(s) {
  const out = []; let grupos = 0; let letras = 0;
  const escapar = (v) => v.replace(/[\s\S]/g, '\\$&');
  const paso = (t, desde) => {
    if (out.length > TOPE_LLAVES_TEXTO || ++grupos > TOPE_GRUPOS_TEXTO || (letras += t.length) > TOPE_LETRAS_TEXTO) return false;
    // la última coma antes de la última `}`: hay una coma seguida de una `}` después de k si y sólo si cae después de k
    const comaFinal = t.lastIndexOf(',', t.lastIndexOf('}'));
    // la próxima coma desde a (la última búsqueda vale para las consultas que caen entre donde empezó y la coma)
    let coma = null;
    const proximaComa = (a) => {
      if (!(coma && coma.desde <= a && (coma.en < 0 || coma.en >= a))) coma = { desde: a, en: t.indexOf(',', a) };
      return coma.en;
    };
    for (let j = desde; j < t.length; j++) {
      const sj = saltoCrudo(t, j);
      if (sj >= 0) { j = sj; continue; }
      if (t[j] !== '{') continue;
      const k = cierreDe(t, j);
      if (k < 0) continue;
      // sin una coma adentro no hay lista, y un rango es corto: no se copia el contenido de cada llave anidada
      const c = proximaComa(j);
      if (c >= 0 && c < k && (letras += k - j) > TOPE_LETRAS_TEXTO) return false;
      const partes = c >= 0 && c < k ? partirPrimerNivel(t.slice(j + 1, k), ',') : [];
      let alternativas = null;
      if (partes.length >= 2) alternativas = partes;
      else if (k - j > 64) { if (t.slice(j + 1, j + 65).includes('..')) return false; }
      else {
        const contenido = t.slice(j + 1, k);
        const r = !/["'$`\\]/.test(contenido) ? rango(contenido) : null;
        if (r) {
          if (r.cuenta > TOPE_LLAVES_TEXTO) return false;
          alternativas = r.gen().map((v) => escapar(String(v).replace(/\\([\s\S])/g, '$1')));
        }
      }
      if (!alternativas) {
        // bash 3.2 cierra `{x}` en la próxima `}` después de una coma: dos lecturas que no se expanden como texto
        if (comaFinal > k) return false;
        continue;
      }
      for (const a of alternativas) if (!paso(t.slice(0, j) + a + t.slice(k + 1), j)) return false;
      return true;
    }
    out.push(t);
    return out.length <= TOPE_LLAVES_TEXTO;
  };
  try { return paso(s, 0) ? out : null; } catch (e) { if (e instanceof RangeError) return null; throw e; }
}

// Desde `pos`, cada corchete, llave, coma, comillas, expansión o escape como `*`; las barras y las letras quedan. Cubre
// lo que puede armar cada carpeta de la palabra cuando sus llaves no se pueden expandir.
function comodinDesde(s, pos) {
  let out = s.slice(0, pos);
  for (let j = pos; j < s.length; j++) {
    const c = s[j];
    const sj = saltoCrudo(s, j);
    if (sj >= 0) { out += '*'; j = sj; continue; }
    if (c === '[') { const k = s.indexOf(']', j + 1); const b = s.indexOf('/', j + 1); out += '*'; if (k >= 0 && (b < 0 || k < b)) j = k; continue; }
    out += /[{}\],$`()|*?]/.test(c) ? '*' : c;
  }
  return out.replace(/\*+/g, '*');
}

// La palabra con llaves y corchetes: la lectura de siempre (con lo que ve escrito, como una carpeta después de un `..`
// o una variable pegada a una llave, que zsh expande antes que las llaves) y cada palabra que sale de expandir las llaves,
// leída aparte. Si no se pueden expandir, en su lugar la palabra con cada parte rara como `*` (comodinDesde).
function expandirConLlavesEnClase(raw, ctx, opts, pos) {
  const o = { ...(opts || {}), llavesExpandidas: true };
  const palabras = expandirLlavesTexto(raw);
  const res = { patterns: [], unknown: false, glob: false, undecidable: false, exhausted: false, reason: null, substitutions: [] };
  const sumar = (r) => {
    for (const p of r.patterns) if (!res.patterns.includes(p)) res.patterns.push(p);
    res.unknown = res.unknown || r.unknown; res.undecidable = res.undecidable || r.undecidable;
    res.exhausted = res.exhausted || r.exhausted; res.reason = res.reason || r.reason;
    res.substitutions.push(...r.substitutions);
  };
  sumar(expandWord(raw, ctx, o));
  if (palabras) for (const p of palabras) sumar(expandWord(p, ctx, o));
  else {
    // una carpeta que queda en `*` puede salir vacía (`{,}`): también sin ella
    const comodin = comodinDesde(raw, pos);
    sumar(expandWord(comodin, ctx, o));
    const sinVacias = comodin.replace(/\/\*(?=\/)/g, '');
    if (sinVacias !== comodin) sumar(expandWord(sinVacias, ctx, o));
    // una barra dentro de unas llaves puede no salir en la alternativa que arma el shell, y con un `..` después cambia
    // qué carpeta cancela: también la palabra con esas barras como `*`
    const marcas = new Int32Array(raw.length + 1);
    for (let j = pos; j < raw.length; j++) {
      const sj = saltoCrudo(raw, j);
      if (sj >= 0) { j = sj; continue; }
      if (raw[j] !== '{') continue;
      const k = cierreDe(raw, j);
      if (k > j) { marcas[j + 1]++; marcas[k]--; }
    }
    let dentro = 0; let sinBarras = '';
    for (let j = 0; j < raw.length; j++) { dentro += marcas[j]; sinBarras += dentro > 0 && raw[j] === '/' ? '*' : raw[j]; }
    if (sinBarras !== raw) sumar(expandWord(comodinDesde(sinBarras, pos), ctx, o));
    res.reason = res.reason || 'llaves y corchetes que no se pueden expandir';
  }
  res.glob = res.patterns.some((p) => !patternIsLiteral(p));
  return res;
}

function expandWord(raw, ctx, opts) {
  ctx = ctx || {};
  const home = ctx.home || os.homedir();
  const asignacion = opts && opts.hereString ? 'literal' : !!(opts && opts.assignment);
  if (!asignacion && !(opts && opts.llavesExpandidas) && raw.includes('{') && raw.includes('[')) {
    const pos = llaveEnClase(String(raw));
    if (pos >= 0) return expandirConLlavesEnClase(String(raw), ctx, opts, pos);
  }
  const subst = [];
  const res = { patterns: [], unknown: false, glob: false, undecidable: false, exhausted: false, reason: null, substitutions: subst };
  let seq;
  try { seq = parsear(raw, ctx, asignacion, subst); } catch (e) {
    // una pila desbordada es lo mismo que «no se puede leer»: nunca una falla que el freno no sepa juzgar (8.14 #26)
    if (!(e instanceof Indecidible) && !(e instanceof RangeError)) throw e;
    res.undecidable = true; res.reason = e instanceof RangeError ? 'una palabra anidada de más' : e.message;
    // lo que no se pudo leer vale `*`: la palabra cruda con todo lo raro como comodín
    res.patterns = [rawAsPattern(raw)];
    res.unknown = true; res.glob = true;
    return res;
  }
  let crudos;
  const total = contar(seq);
  if (ctx.budget && !ctx.budget.take(total)) {
    res.exhausted = true; res.undecidable = true; res.reason = 'el presupuesto de expansiones';
    crudos = grueso(seq, raw);
  } else {
    try { crudos = generar(seq, ctx.expired); } catch (e) {
      if (!(e instanceof Indecidible)) throw e;
      res.exhausted = true; res.undecidable = true; res.reason = e.message;
      crudos = grueso(seq, raw);
    }
  }
  // bash parte una variable sin comillas en sus blancos; zsh no: las dos lecturas
  const lecturas = [];
  for (const crudo of crudos) {
    // zsh corta la palabra entera en el NUL; la palabra entera queda también (la marca puede venir escrita en el texto)
    const k = crudo.indexOf(ZSH_NUL_MARK);
    for (const c of k < 0 ? [crudo] : [crudo.slice(0, k), crudo]) {
      if (!c.includes(PARTIR)) { lecturas.push(c); continue; }
      lecturas.push(c.split(PARTIR).join(''));
      for (const pedazo of c.split(new RegExp(PARTIR + '\\s+'))) if (pedazo) lecturas.push(pedazo);
    }
  }
  const vistos = new Set();
  for (const c of lecturas) {
    const { patron, desconocido } = terminar(c, home);
    if (desconocido) res.unknown = true;
    if (!vistos.has(patron)) { vistos.add(patron); res.patterns.push(patron); }
  }
  // Lo desconocido vale `*`, y un `*` del shell no casa con un nombre que empieza con punto: `${P}.tycon` quedaba como
  // `*.tycon`, que no puede ser `.tycon`. Pero una variable no es un comodín: vacía, deja `.tycon`; terminada en barra,
  // deja `<alguna carpeta>/.tycon`. Esas dos lecturas van aparte, para quien juzga lo que se borra o se escribe. En la
  // segunda lo desconocido es sólo la barra: lo que sigue es el nombre tal como está escrito, y no un comodín (`.$ext`
  // como `.*` casaba con cualquier carpeta que empieza con punto)
  if (res.unknown) {
    const otras = new Set();
    for (const c of lecturas) {
      if (!c.includes(DESCONOCIDO)) continue;
      for (const r of [c.split(DESCONOCIDO).join(''), c.split(DESCONOCIDO).join('/')]) {
        const { patron } = terminar(r, home);
        if (!vistos.has(patron)) otras.add(patron);
      }
    }
    res.unknownReadings = [...otras];
  }
  res.glob = res.patterns.some((p) => !patternIsLiteral(p));
  if (ctx.shellOptionsChanged) { res.undecidable = true; res.reason = res.reason || 'un comando que cambia cómo el shell lee las palabras'; }
  return res;
}

/**
 * Dónde cierra la clase que abre el `[` del patrón `p[i]` (un patrón ya leído: sus comillas y sus `$` son letras),
 * como lo lee el shell: un `!` o un `^` al principio niega, un `]` justo después es una letra de la clase, un escape
 * no la cierra y `[:alpha:]` (también `[=a=]` y `[.a.]`) va entero. -1 si no cierra: entonces el `[` es una letra.
 * El texto crudo de un comando lo lee el parser, que además salta comillas y expansiones.
 */
function globClassEnd(p, i) {
  let k = i + 1;
  if (p[k] === '!' || p[k] === '^') k++;
  if (p[k] === ']') k++;
  return cierreDeClase(p, k, (j) => (p[j] === '\\' ? j + 1 : -1));
}
/**
 * El cierre de una clase recorriendo `p` desde `k0`: `saltar(j)` dice dónde termina lo que empieza en `j` y no cierra
 * (un escape, unas comillas), o -1. Lo recorrido se guarda por texto: buscar el cierre letra por letra en cada `[` de
 * una palabra larga tarda el cuadrado o el cubo del largo, y el freno se pasa de su reloj (con el reloj vencido, el
 * registro deja pasar el comando). El cierre de un `[:` se busca una sola vez por tramo.
 */
let cierresGuardados = { texto: null, saltar: null, memo: null, sinCierre: null };
function cierreDeClase(p, k0, saltar, guardado, cruzaBarra, llano) {
  let g = guardado;
  if (!g) {
    if (cierresGuardados.texto !== p || cierresGuardados.saltar !== String(saltar)) {
      cierresGuardados = { texto: p, saltar: String(saltar), memo: new Map(), sinCierre: {} };
    }
    g = cierresGuardados;
  }
  // la próxima barra desde a (la última búsqueda vale para las consultas que caen entre donde empezó y la barra)
  const barra = (a) => {
    const u = g.barra;
    if (u && u.desde <= a && (u.en < 0 || u.en >= a)) return u.en;
    const en = p.indexOf('/', a); g.barra = { desde: a, en }; return en;
  };
  const camino = [];
  let k = k0; let r = -1;
  while (k < p.length) {
    if (g.memo.has(k)) { r = g.memo.get(k); break; }
    camino.push(k);
    const s = saltar(k);
    if (s >= 0) {
      // una barra escapada o entre comillas sigue siendo una barra; la de una expansión puede no salir en su valor
      const b = barra(k);
      if (!cruzaBarra && !((p[k] === '$' && (p[k + 1] === '(' || p[k + 1] === '{')) || p[k] === '`') && b >= 0 && b <= s) break;
      k = s + 1; continue;
    }
    const c = p[k];
    // bash nunca deja que una clase cruce una barra: `x[]/y]` son dos carpetas, y el `[` es una letra. zsh sí la deja
    // adentro de la clase (`us[r/]` casa con `usr`): esa lectura la pide quien pasa `cruzaBarra`
    if (c === '/' && !cruzaBarra) break;
    if (c === ']') { r = k; break; }
    // zsh lee `[:alpha:]` como bash, pero no `[.x.]` ni `[=x=]`: la lectura `llano` sólo salta los primeros
    if (c === '[' && (llano ? p[k + 1] === ':' : /[:=.]/.test(p[k + 1] || ''))) {
      const d = p[k + 1] + ']';
      // la última búsqueda de cada cierre vale para las consultas que caen entre donde empezó y donde lo encontró
      const u = g.sinCierre[d];
      const f = u && u.desde <= k + 2 && (u.en < 0 || u.en >= k + 2) ? u.en : p.indexOf(d, k + 2);
      g.sinCierre[d] = u && u.en === f && u.desde <= k + 2 ? u : { desde: k + 2, en: f };
      if (f >= 0) { const b = barra(k); if (!cruzaBarra && b >= 0 && b < f + 2) break; k = f + 2; continue; }
    }
    k++;
  }
  for (const x of camino) g.memo.set(x, r);
  return r;
}
/** ¿El patrón no tiene comodines sin escapar? */
function patternIsLiteral(p) {
  for (let i = 0; i < p.length; i++) { if (p[i] === '\\') { i++; continue; } if ('*?['.includes(p[i])) return false; }
  return true;
}
/** El texto de un patrón literal (sin los escapes). */
function patternToLiteral(p) { return String(p).replace(/\\([\s\S])/g, '$1'); }
/** El patrón como RegExp anclada: `*` y `?` no cruzan `/`. `{ nocase: true }` sin distinguir mayúsculas. */
function patternToRegExp(p, opciones) {
  let re = '';
  for (let i = 0; i < p.length; i++) {
    const c = p[i];
    if (c === '\\' && i + 1 < p.length) { re += p[++i].replace(/[.*+?^${}()|[\]\\/]/g, '\\$&'); continue; }
    if (c === '*') { re += '[^/]*'; continue; }
    if (c === '?') { re += '[^/]'; continue; }
    if (c === '[') {
      const k = globClassEnd(p, i);
      if (k > 0) {
        let clase = p.slice(i + 1, k);
        const niega = /^[!^]/.test(clase);
        if (niega) clase = clase.slice(1);
        // con un escape o una clase de POSIX, cualquier letra: el lado seguro es casar de más. Lo mismo una negación sin
        // distinguir mayúsculas: `/[^P]/i` no casa con `p`, y el shell sí (`[!P]roduction`)
        const floja = /\\|\[[:=.]/.test(clase) || (niega && opciones && opciones.nocase);
        re += floja ? '[^/]' : '[' + (niega ? '^' : '') + clase.replace(/[\\\]^]/g, '\\$&') + ']';
        i = k; continue;
      }
    }
    re += c.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
  }
  return new RegExp('^' + re + '$', opciones && opciones.nocase ? 'i' : '');
}

// ── 5. variables, arreglos y opciones del propio comando (story 8.14) ─────────────────────────
const OPCIONES_INOCUAS = new Set(['pipefail', 'errexit', 'unset', 'xtrace', 'verbose', 'clobber']);
const normOpcion = (o) => String(o).toLowerCase().replace(/_/g, '').replace(/^no/, '');

// ── las opciones pasadas al INVOCAR un shell (8.14 #20) ──
// `zsh -o braceccl -c '…'`, `zsh --braceccl -c '…'`, `bash -O extglob -c '…'`: el texto de `-c` se lee con otras reglas.
// Banderas de una letra que no tocan cómo se leen los nombres (`-c`, `-l`, `-e`, `-x`, `-f` —en zsh sin rc, en bash sin
// comodines: menos nombres, nunca más—…) y opciones largas de arranque (`--login`, `--norc`…). Todo lo demás cuenta.
const SHELLS = new Set(['bash', 'sh', 'zsh', 'dash', 'ksh']);
/** Los programas que corren otro programa que se les nombra y le pasan su entrada (`docker run -i img bash < x`). */
const CORREN_OTRO_PROGRAMA = new Set(['docker', 'podman', 'nerdctl', 'kubectl', 'oc', 'lxc', 'incus', 'nsenter', 'chroot',
  'unshare', 'firejail', 'flatpak-spawn', 'distrobox', 'toolbox', 'wsl']);
const HARMLESS_FLAGS = /^[-+][bcefilnprsuvx]+$/;
const HARMLESS_LONG_OPTIONS = new Set(['login', 'rc', 'rcs', 'globalrcs', 'profile', 'rcfile', 'initfile', 'verbose', 'editing', 'restricted',
  'debugger', 'help', 'version', 'interactive', 'posix', 'xtrace', 'errexit', 'unset', 'pipefail', 'clobber']);
const SHELL_PREFIXES = new Set(['sudo', 'env', 'exec', 'nohup', 'time', 'nice', 'command', 'builtin']);
function invokesShellWithOptions(w) {
  let i = 0;
  while (i < w.length) {                                                  // `sudo -E`, `env -i A=b`, `nice -n 5`…
    const b = w[i].replace(/^\\/, '').split('/').pop();
    if (!SHELL_PREFIXES.has(b)) break;
    i++;
    while (i < w.length && (/^-/.test(w[i]) || (b === 'env' && /^[A-Za-z_]\w*=/.test(w[i])))) i += /^-[nu]$/.test(w[i]) ? 2 : 1;
  }
  if (!SHELLS_DEL_LECTOR.has((w[i] || '').replace(/^\\/, '').split('/').pop())) return false;
  for (let k = i + 1; k < w.length; k++) {
    const a = w[k];
    if (a === '--' || a === '-' || !/^[-+]/.test(a)) return false;       // el guion o el texto: lo que sigue son sus argumentos
    if (/^--/.test(a)) {
      const name = normOpcion(a.slice(2).replace(/-/g, ''));
      if (name === 'rcfile' || name === 'initfile') { k++; continue; }
      if (!HARMLESS_LONG_OPTIONS.has(name)) return true;
      continue;
    }
    if (/^[-+][A-Za-z]*[oO]$/.test(a)) {                                   // `-o <opción>`, `-fo <opción>`, `-O <opción>`
      const o = w[k + 1];
      if (o === undefined) return false;
      if (/O$/.test(a) || !OPCIONES_INOCUAS.has(normOpcion(o))) return true;
      k++;
      if (/c/.test(a)) return false;
      continue;
    }
    if (!HARMLESS_FLAGS.test(a)) return true;
    if (/c/.test(a)) return false;                                          // `-c`: lo que sigue es el texto
  }
  return false;
}

/**
 * ¿Este comando simple cambia cómo el shell lee las palabras? `setopt`, `unsetopt`, `emulate`, `shopt -s|-u|-o`,
 * `set -o|+o <opción>` — salvo las opciones que no tocan nombres (`pipefail`, `errexit`, `nounset`, `xtrace`,
 * `verbose`, `noclobber`: `set -euo pipefail` es de todos los días).
 * @param {{words:string[]}|string[]} parsed lo de `parseSimpleCommand`, o sus palabras
 */
function changesShellOptions(parsed) {
  // `GLOBIGNORE=…` prende `dotglob` en bash: un comodín sin punto empieza a casar con `.tycon-pipeline` (8.14)
  if (!Array.isArray(parsed) && (parsed.assignments || []).some((a) => a.name === 'GLOBIGNORE')) return true;
  const w = (Array.isArray(parsed) ? parsed : parsed.words).map((x) => tokens(x)[0] || '');
  let i = 0;
  while (i < w.length && (w[i] === 'builtin' || w[i] === 'command')) i++;
  const prog = (w[i] || '').replace(/^\\/, '');
  const args = w.slice(i + 1);
  if (prog === 'setopt' || prog === 'unsetopt' || prog === 'emulate') return args.length > 0;
  if (invokesShellWithOptions(w)) return true;
  if (prog === 'shopt') return args.some((a) => /^-[a-z]*[suo]/.test(a));
  if (prog === 'set') {
    for (let k = 0; k < args.length; k++) {
      if (!/^[-+][A-Za-z]*o[A-Za-z]*$/.test(args[k])) continue;
      const o = args[k + 1];
      if (o === undefined || /^[-+]/.test(o)) continue;
      if (!OPCIONES_INOCUAS.has(normOpcion(o))) return true;
      k++;
    }
  }
  return false;
}

const OPENS_BRANCH = new Set(['if', 'while', 'until', 'case', 'for', 'select', 'repeat', 'foreach']);
const CLOSES_BRANCH = new Set(['fi', 'done', 'esac', 'end']);

/**
 * Suma a `ctx` (`vars`, `arrays`) lo que asigna este comando simple, EN ORDEN: quien llama recorre los
 * segmentos y expande las palabras de cada uno con lo que había antes. Un valor nuevo se SUMA al anterior
 * (la unión: una rama de un `if` no borra la otra). `for X in …`, `select X`, `read … X` dejan X desconocida;
 * `unset X` la olvida.
 * `opts.previousSep`: el separador del segmento ANTERIOR (`segs[k - 1].sep`, o '' en el primero). Con él, una asignación
 * que corre seguro y en el mismo shell —primer segmento o detrás de `;`/salto de línea, fuera de un `if`/`case`/lazo—
 * REEMPLAZA el valor, como el shell (8.14 #28: `OUT=<protegida>; ls $OUT; OUT=build; rm -rf $OUT/*` frenaba). Detrás de
 * `&&`, `||`, `|`, `&`, `(` o `)` puede no correr o correr en una subshell: la unión. Sin `opts`, la unión de siempre.
 */
function applyAssignments(ctx, parsed, opts) {
  ctx.vars = ctx.vars || {}; ctx.arrays = ctx.arrays || {};
  // `ctx.keepPrior` (la segunda lectura de `leerComando`): una variable sin valor en este comando arranca con lo
  // que valía antes de él, el del ambiente o «no sé», en vez de nada. `ctx.mayNotRun` avisa que hubo una asignación que
  // puede no correr, y que hace falta la segunda lectura
  const sumar = (mapa, nombre, valores) => {
    const tiene = Object.prototype.hasOwnProperty.call(mapa, nombre);
    if (!tiene) ctx.mayNotRun = true;
    const delAmbiente = mapa === ctx.vars && ctx.env && Object.prototype.hasOwnProperty.call(ctx.env, nombre);
    const prev = tiene ? [].concat(mapa[nombre]) : ctx.keepPrior ? [delAmbiente ? escLit(ctx.env[nombre]) : DESCONOCIDO] : [];
    noteOuter(ctx, mapa, nombre);
    mapa[nombre] = [...new Set([...prev, ...valores])];
  };
  // la profundidad de ramas (`if`, `case`, `for`, `while`…) se lleva en ctx: adentro, siempre la unión
  const w0 = parsed.words.map((x) => tokens(x)[0] || '');
  if (CLOSES_BRANCH.has(w0[0])) ctx.branchDepth = Math.max(0, (ctx.branchDepth || 0) - 1);
  const opens = parsed.reserved.some((r) => OPENS_BRANCH.has(r)) || OPENS_BRANCH.has(w0[0]);
  const replaces = !!opts && (opts.previousSep === '' || opts.previousSep === ';') && !(ctx.branchDepth > 0) && !opens;
  // `X=a cmd` sólo vale para ese comando: no reemplaza la X del shell (`export`/`typeset`… sí). `ctx.replaced` dice qué
  // nombres reemplazó ESTE comando, para que quien lleva datos propios de cada variable los olvide también
  ctx.replaced = new Set();
  // `opts.apart`: el segmento corre en otro shell o adentro de un grupo que puede no correr (`segmentsApart`). En la
  // segunda lectura no reemplaza: suma a lo de antes. En la de siempre reemplaza como hasta ahora
  const reemplazar = (mapa, nombre, valores) => {
    if (opts && opts.apart) {
      ctx.mayNotRun = true;
      if (ctx.keepPrior) { sumar(mapa, nombre, valores); return; }
    }
    noteOuter(ctx, mapa, nombre);
    mapa[nombre] = [...new Set(valores)]; ctx.replaced.add(nombre);
  };
  const setterFor = (a) => (replaces && (!parsed.words.length || a.builtin) ? reemplazar : sumar);
  // un valor que es SÓLO algo sin resolver (`F=$(ls …)`, `F=$X`) se guarda como DESCONOCIDO, no como el comodín `*`: al
  // usarla, quien juzga tiene que poder distinguir «no sé qué vale» de «el shell expande un comodín» (8.14, T30)
  // (`P="$A$B"` deja `**`: también es sólo lo que no se sabe, T-1756)
  const patrones = (r) => r.patterns.map((p) => (r.unknown && /^\*+$/.test(p) ? DESCONOCIDO : p));
  for (const a of parsed.assignments) {
    const assign = setterFor(a);
    if (a.array) {
      const elementos = a.array.flatMap((w) => patrones(expandWord(w, ctx)));
      if (a.op === '+=') sumar(ctx.arrays, a.name, elementos);
      else assign(ctx.arrays, a.name, elementos);
      continue;
    }
    const valores = patrones(expandWord(a.raw, ctx, { assignment: true }));
    // un elemento (`J[0]=x`) siempre suma a los otros del arreglo, como hasta ahora; pide la segunda lectura si puede no
    // correr o corre aparte, como una variable
    if (a.element) {
      if (assign !== reemplazar || (opts && opts.apart)) sumar(ctx.arrays, a.name, valores);
      else { noteOuter(ctx, ctx.arrays, a.name); ctx.arrays[a.name] = [...new Set([...[].concat(ctx.arrays[a.name] || []), ...valores])]; }
      continue;
    }
    if (a.op === '+=') {
      const prev = ctx.vars[a.name] ? [].concat(ctx.vars[a.name]) : [DESCONOCIDO];
      assign(ctx.vars, a.name, prev.flatMap((p) => valores.map((v) => p + v)));
    } else assign(ctx.vars, a.name, valores);
  }
  if (opens) ctx.branchDepth = (ctx.branchDepth || 0) + 1;
  const w = parsed.words.map((x) => tokens(x)[0] || '');
  if ((w[0] === 'for' || w[0] === 'select') && /^[A-Za-z_]\w*$/.test(w[1] || '')) sumar(ctx.vars, w[1], [DESCONOCIDO]);
  if (w[0] === 'read') {
    for (let k = 1; k < w.length; k++) {
      if (/^-[A-Za-z]*a$/.test(w[k]) || w[k] === '-A') {                    // `read -a arr`: el arreglo, desconocido
        if (/^[A-Za-z_]\w*$/.test(w[k + 1] || '')) sumar(ctx.arrays, w[++k], [DESCONOCIDO]);
        continue;
      }
      if (/^-[A-Za-z]*[dinNptu]$/.test(w[k])) { k++; continue; }            // opciones con argumento
      if (/^-/.test(w[k])) continue;
      if (/^[A-Za-z_]\w*$/.test(w[k])) sumar(ctx.vars, w[k], [DESCONOCIDO]);
    }
  }
  if (w[0] === 'unset') {
    // un `unset` que puede no correr o corre aparte: en la segunda lectura la variable conserva lo que valía
    const unsure = !replaces || !!(opts && opts.apart);
    for (const x of w.slice(1)) {
      const had = Object.prototype.hasOwnProperty.call(ctx.vars, x) || Object.prototype.hasOwnProperty.call(ctx.arrays, x);
      if (unsure && had) { ctx.mayNotRun = true; if (ctx.keepPrior) continue; }
      noteOuter(ctx, ctx.vars, x); noteOuter(ctx, ctx.arrays, x); delete ctx.vars[x]; delete ctx.arrays[x];
    }
  }
  return ctx;
}

const APART = ['|', '|&', '&'];
/**
 * Por segmento (`segmentos(…, { conGrupos: true })`): ¿corre en otro shell, o adentro de un grupo que puede no correr?
 * Corre aparte:
 * - el seguido de `|`, `|&` o `&`, también cuando el partidor juntó ese separador con la apertura o el cierre de un
 *   grupo (`R=/a & { …`);
 * - todo lo que está antes de un `&`: puede ser parte de la lista que se manda al fondo (`R=/a && ( true ) &`,
 *   `R=/a && if x; then y; fi &`). Puede contar de más (`R=/a; x &`), y eso sólo pide la segunda lectura;
 * - todo lo de adentro de `( … )`, y de un `{ … }` que no es lo primero (no se distingue `; {` de `&& {`: los dos cuentan)
 *   o que termina en `|` o `&`, también con redirecciones en el medio (`{ R=/a; } > l |`).
 * Lo que recibe una tubería (`cat x | { R=/a; }`) no se ve acá: lo lleva `leerSegmentos`. Cada segmento se mira una
 * vez, más las redirecciones que siguen al cierre de un grupo.
 */
function segmentsApart(segs) {
  const ids = segs.map((s) => new Set((s.grupos || []).map((g) => g.id)));
  const seen = (k) => SEPARATORS_SEEN.get(segs[k]) || [segs[k].sep];
  const apartSep = (k) => seen(k).some((s) => APART.includes(s));
  // detrás del cierre de un grupo, el partidor deja aparte sus redirecciones (`} > l |`): un segmento de afuera (con
  // menos grupos) hecho sólo de redirecciones. El separador que cuenta es el de la última
  const outer = (j) => ids[j + 1].size < ids[j].size && [...ids[j + 1]].every((id) => ids[j].has(id));
  const skipRedirections = (k) => {
    let j = k;
    while (segs[j].sep === ')' && segs[j + 1] && outer(j) && String(segs[j + 1].texto).trim() && soloRedirecciones(segs[j + 1].texto)) j++;
    return j;
  };
  // la lista que se manda al fondo: desde cada `&` hacia atrás, hasta el `;`, el salto de línea o el `&` anterior del
  // mismo nivel (o de uno de afuera). Lo de un grupo de adentro de la lista no la corta
  // (un `if`, un lazo o un `case` no son grupos para el partidor: sus `;` de adentro tampoco cortan la lista)
  const background = new Array(segs.length).fill(false);
  const ENDS_LIST = [';', '&', ''];
  const firstWord = (j) => (/^\s*([^\s;&|()]+)/.exec(segs[j].texto) || [])[1];
  const closesBlock = (j) => ['fi', 'done', 'esac'].includes(firstWord(j));
  const opensBlock = (j) => ['if', 'while', 'until', 'for', 'select', 'case'].includes(firstWord(j));
  segs.forEach((s, k) => {
    if (!seen(k).includes('&')) return;
    background[k] = true;
    const level = segs[k + 1] ? new Set([...ids[k]].filter((id) => ids[k + 1].has(id))) : new Set();
    let depth = closesBlock(k) ? 1 : 0;
    for (let j = k - 1; j >= 0 && !background[j]; j--) {
      if (closesBlock(j)) depth++;
      const atLevel = [...ids[j]].every((id) => level.has(id));
      if (!depth && atLevel && seen(j).some((x) => ENDS_LIST.includes(x))) break;
      background[j] = true;
      if (opensBlock(j) && depth) depth--;
    }
  });
  const unsure = new Set();
  segs.forEach((seg, k) => {
    for (const g of seg.grupos || []) {
      const opens = !k || !ids[k - 1].has(g.id);
      const closes = !segs[k + 1] || !ids[k + 1].has(g.id);
      if (g.k === 'sub' || (opens && k && segs[k - 1].sep !== ';') || (closes && apartSep(skipRedirections(k)))) unsure.add(g.id);
    }
  });
  return segs.map((seg, k) => apartSep(k) || background[k] || [...ids[k]].some((id) => unsure.has(id)));
}

/** Las variables y arreglos que define todo el texto, en orden (segmento por segmento). */
function commandVariables(texto, ctx) {
  const c = ctx || { vars: {}, arrays: {} };
  const segs = segmentos(texto);
  segs.forEach((seg, k) => applyAssignments(c, parseSimpleCommand(seg.texto), { previousSep: k ? segs[k - 1].sep : '' }));
  return c;
}

// ── el programa que un intérprete lee de su entrada ──────────────────────────────────────────────────────────

// Intérpretes que, sin un archivo de programa, leen el programa de la entrada estándar.
const LEE_SU_PROGRAMA = /^(?:python(?:\d+(?:\.\d+)*)?|pypy\d*|node|nodejs|bun|deno|perl|ruby|php|osascript|pwsh|powershell)$/;
// opciones que llevan su valor aparte (`-W ignore`, `-l JavaScript`, `-r ./x.js`)
const OPCION_CON_VALOR = new Set(['-W', '-X', '-l', '-r', '--require', '--import']);
// el programa va en un argumento: lo que llega por la entrada es dato
const PROGRAMA_EN_ARGUMENTO = /^(?:-[A-Za-z]*[ce]|--eval|-p|--print|-m|-Command)$/;
const ENTRADA = new Set(['-', '/dev/stdin', '/dev/fd/0']);

/**
 * Si las palabras de una etapa corren un intérprete que lee su programa de la entrada: `{ interprete, conGuion,
 * despues }` (`despues`: las palabras que siguen al `-` o a `/dev/stdin`, que son los argumentos del programa), o null.
 * El intérprete se busca en toda la etapa: así también se ve detrás de `env`, `time -p`, `arch`, `stdbuf` o `uv run`.
 */
function lectorDePrograma(palabras) {
  const w = [];
  for (let i = 0; i < palabras.length; i++) {
    const p = palabras[i].replace(/^[({]+/, '');
    if (/^\d*(?:[<>]{1,3}|&>>?|>&|<&|<>)$/.test(p)) { i++; continue; }      // una redirección y su destino
    if (/^\d*(?:[<>]|&>)/.test(p)) continue;                                // la redirección pegada a su destino
    if (p && p !== '}' && p !== ')') w.push(p);
  }
  const i = w.findIndex((p) => LEE_SU_PROGRAMA.test(p.replace(/^.*[\\/]/, '').toLowerCase().replace(/\.exe$/, '')));
  if (i < 0) return null;
  const interprete = w[i].replace(/^.*[\\/]/, '').toLowerCase().replace(/\.exe$/, '');
  for (let k = i + 1; k < w.length; k++) {
    if ((interprete === 'deno' || interprete === 'bun') && w[k] === 'run') continue;
    if (ENTRADA.has(w[k])) return { interprete, conGuion: true, despues: w.slice(k + 1) };
    if (OPCION_CON_VALOR.has(w[k])) { k++; continue; }
    if (PROGRAMA_EN_ARGUMENTO.test(w[k])) return null;
    if (w[k].startsWith('-')) continue;
    return null;                                                            // un archivo de programa: la entrada es dato
  }
  return { interprete, conGuion: false, despues: [] };
}

/** Cada índice de `s` entre `desde` y `hasta` fuera de comillas y escapes, con su carácter. */
function* fueraDeComillas(s, desde, hasta) {
  for (let i = desde; i < hasta; i++) {
    const c = s[i];
    if (c === '\\') { i++; continue; }
    if (c === "'" || c === '"' || (c === '$' && s[i + 1] === "'")) { i = finDeComillas(s, i) - 1; continue; }
    yield [i, c];
  }
}

/** Dónde corta la tubería el carácter `c` en `k` (lo que sigue empieza otra), o -1 si no corta. */
function corteEn(s, k, c) {
  const sig = s[k + 1];
  if (c === ';' || c === '`' || c === '(' || c === '\n') return k + 1;
  if (c === '{' && /\s/.test(sig || '')) return k + 1;
  if ((c === '&' && sig === '&') || (c === '|' && sig === '|')) return k + 2;
  if (c === '&' && s[k - 1] !== '>' && s[k - 1] !== '<' && sig !== '>') return k + 1;
  return -1;
}

/** Dónde empieza el comando (la tubería entera) que contiene la posición `i`: después del `;`, `&&`, `(`… anterior. */
function inicioDeLaTuberia(s, i) {
  let ini = s.lastIndexOf('\n', i - 1) + 1;
  while (ini >= 2 && s[ini - 2] === '\\') ini = s.lastIndexOf('\n', ini - 3) + 1;   // la línea continuada con `\`
  let corte = ini;
  for (const [k, c] of fueraDeComillas(s, ini, i)) {
    const nuevo = corteEn(s, k, c);
    if (nuevo >= 0) corte = nuevo;
  }
  return corte;
}

/**
 * Dónde empieza la última etapa de la tubería que contiene la posición `i`: lo mismo que la última de
 * `etapas(s.slice(inicioDeLaTuberia(s, i), i))`, para posiciones que crecen y sin volver a leer el renglón ni la tubería
 * desde su principio cada vez. Sigue la lectura fuera de comillas desde donde quedó mientras el renglón (con sus
 * continuaciones) sea el mismo, y lleva el último `|` desde el corte. Con miles de `<<<` en un renglón o en una tubería
 * larga, leerla entera por cada uno es cuadrático. Una posición menor que la anterior se lee entera.
 */
function lectorDeEtapas(s) {
  let anterior = -1;
  let visto = 0;                                          // hasta dónde se miraron los saltos de renglón
  let renglon = -1;
  let lectura = null;
  let pendiente = null;                                   // la próxima posición de la lectura, si todavía no se usó
  let corte = 0;
  let etapa = 0;                                          // después del último `|` que parte etapas desde el corte
  return (i) => {
    if (i < anterior) { const e = etapas(s.slice(inicioDeLaTuberia(s, i), i)); return i - e[e.length - 1].length; }
    anterior = i;
    // un salto de renglón sin `\` delante empieza otro
    let ini = renglon < 0 ? 0 : renglon;
    for (; visto < i; visto++) if (s[visto] === '\n' && (visto === 0 || s[visto - 1] !== '\\')) ini = visto + 1;
    if (ini !== renglon) { renglon = ini; lectura = fueraDeComillas(s, ini, s.length); pendiente = null; corte = ini; etapa = ini; }
    for (;;) {
      if (!pendiente) { const r = lectura.next(); if (r.done) break; pendiente = r.value; }
      const [k, c] = pendiente;
      if (k >= i) break;
      pendiente = null;
      const nuevo = corteEn(s, k, c);
      if (nuevo >= 0) { corte = nuevo; etapa = nuevo; }
      // el `|` como lo cuenta `etapas` sobre el texto que empieza en el corte (ahí no tiene nada antes)
      else if (c === '|' && s[k + 1] !== '|' && (k === corte || s[k - 1] !== '|')) etapa = k + 1;
    }
    return etapa;
  };
}

/**
 * Las etapas y el final del comando que empieza en cada posición de `s`, leídos una sola vez para el texto entero. La
 * lectura fuera de comillas que arranca en una posición pasa siempre por las mismas posiciones después, así que lo que
 * viene después de una ya leída se guarda: con un `<<<` en cada etapa de una tubería larga, o en cada renglón de un
 * comando continuado, leer el resto del comando por cada uno es cuadrático.
 *   · `corte(p)`: el primer `|` que parte etapas (`{ k, fin: false }`) o el final del comando (`{ k, fin: true }`, como
 *     `finDelComando`) que sigue a `p`;
 *   · `primerPrograma(p)`: lo que `lectorDePrograma` lee en la primera etapa con un intérprete desde la que empieza en
 *     `p` (después de un `|`) hasta el final del comando, o null.
 */
function lectorDeComandos(s) {
  const cortes = new Map();
  const corte = (p) => {
    const camino = [];
    let i = p;
    let r = null;
    while (!r) {
      if (cortes.has(i)) { r = cortes.get(i); break; }
      if (i >= s.length) { r = { k: s.length, fin: true }; break; }
      camino.push(i);
      const c = s[i];
      if (c === '\\') { i += 2; continue; }
      if (c === "'" || c === '"' || (c === '$' && s[i + 1] === "'")) { i = finDeComillas(s, i); continue; }
      const sig = s[i + 1];
      if (c === ';' || c === '`' || c === ')' || c === '\n' || (c === '&' && sig === '&') || (c === '|' && sig === '|')) r = { k: i, fin: true };
      else if (c === '&' && s[i - 1] !== '>' && s[i - 1] !== '<' && sig !== '>') r = { k: i, fin: true };
      else if (c === '|' && s[i - 1] !== '|') r = { k: i, fin: false };
      else i++;
    }
    for (const q of camino) cortes.set(q, r);
    return r;
  };
  const programas = new Map();
  const primerPrograma = (p) => {
    const camino = [];
    let q = p;
    let r = null;
    for (;;) {
      if (programas.has(q)) { r = programas.get(q); break; }
      camino.push(q);
      const b = corte(q);
      r = lectorDePrograma(tokens(s.slice(q, b.k)));
      if (r || b.fin) break;
      q = b.k + 1;
    }
    for (const x of camino) programas.set(x, r);
    return r;
  };
  return { corte, primerPrograma };
}

/** El texto desde `i` hasta el final del comando (el `;`, `&&`, `)`… siguiente, o el fin de la línea). */
function finDelComando(s, i, hasta) {
  for (const [k, c] of fueraDeComillas(s, i, hasta)) {
    const sig = s[k + 1];
    if (c === ';' || c === '`' || c === ')' || c === '\n' || (c === '&' && sig === '&') || (c === '|' && sig === '|')) return k;
    if (c === '&' && s[k - 1] !== '>' && s[k - 1] !== '<' && sig !== '>') return k;
  }
  return hasta;
}

/** Las etapas de una tubería, por sus `|` fuera de comillas. */
function etapas(s) {
  const out = [];
  let ini = 0;
  for (const [k, c] of fueraDeComillas(s, 0, s.length)) if (c === '|' && s[k + 1] !== '|' && s[k - 1] !== '|') { out.push(s.slice(ini, k)); ini = k + 1; }
  out.push(s.slice(ini));
  return out;
}

/**
 * Lo que llega a la entrada estándar de un intérprete como su programa, por un heredoc (`python3 - <<EOF`) o un
 * here-string (`python3 <<< '…'`): `[{ interprete, conGuion, despues, cuerpo, comillas }]`. Cuenta el intérprete de la
 * etapa que recibe el texto y el de las etapas que le siguen en la tubería (`cat <<EOF | python3`), también en la
 * línea que sigue al cierre cuando la del `<<` termina en `|`. `comillas`: el shell no expande el texto.
 */
function programasPorEntrada(cmd) {
  const s = String(cmd);
  if (!s.includes('<<')) return [];
  const out = [];
  // dónde empieza la etapa de cada posición, leído una vez por renglón: los heredocs van sobre el texto y los
  // here-strings sobre el texto sin heredocs, cada uno en orden
  const etapasEn = new Map();
  const etapaEn = (texto, indice) => {
    if (!etapasEn.has(texto)) etapasEn.set(texto, lectorDeEtapas(texto));
    return etapasEn.get(texto)(indice);
  };
  for (const h of heredocs(s)) {
    const antes = s.slice(etapaEn(s, h.indice), h.indice);
    const despues = etapas(h.resto.slice(0, finDelComando(h.resto, 0, h.resto.length)));
    // la línea que sigue al cierre, si la del `<<` termina en `|`
    if (h.fin < s.length && /\|\s*$/.test(h.resto)) {
      const f = s.indexOf('\n', h.fin + 1);
      const sig = s.slice(h.fin + 1, f < 0 ? s.length : f);
      despues.push(...etapas(sig.slice(0, finDelComando(sig, 0, sig.length))));
    }
    for (const etapa of [`${antes} ${despues[0]}`, ...despues.slice(1)]) {
      const l = lectorDePrograma(tokens(etapa));
      if (l) { out.push({ ...l, cuerpo: h.cuerpo, comillas: h.comillas }); break; }
    }
  }
  // los here-strings: lo que sigue a cada uno hasta el final de su comando se lee una sola vez para el texto entero
  const sin = sinHeredocs(s);
  const comandos = lectorDeComandos(sin);
  // Una etapa sin comillas, sin `$` ni comillas invertidas y con cada `\` antes de un salto se parte en palabras sólo por
  // los blancos. Ahí, un here-string con un blanco a cada lado y sin una redirección delante no cambia qué programa corre
  // la etapa: sus palabras son redirecciones y el lector de programas las saltea. Entonces la etapa se lee una vez para
  // todos los suyos; con miles de `<<<` en un comando continuado, leerla entera por cada uno es cuadrático. En cualquier
  // otro caso se lee la etapa de cada uno, como siempre.
  const blanco = (c) => c === ' ' || c === '\t' || c === '\n';
  const programaDeLaEtapa = new Map();
  const programaSinMirarElHereString = (k, f, ini, fin) => {
    if (k > ini && !(blanco(sin[k - 1]) && !(sin[k - 1] === '\n' && sin[k - 2] === '\\'))) return undefined;
    if ((f < fin && !blanco(sin[f])) || sin[f - 1] === '\\') return undefined;
    let j = k - 1;
    while (j >= ini && (blanco(sin[j]) || sin[j] === '\\')) j--;
    if (j >= ini && /[<>&]/.test(sin[j])) return undefined;
    const clave = `${ini}:${fin}`;
    if (!programaDeLaEtapa.has(clave)) {
      const etapa = sin.slice(ini, fin);
      programaDeLaEtapa.set(clave, /["'`$]|\\(?!\n)/.test(etapa) ? undefined : lectorDePrograma(tokens(etapa)));
    }
    return programaDeLaEtapa.get(clave);
  };
  for (const [k] of fueraDeComillas(sin, 0, sin.length)) {
    if (!sin.startsWith('<<<', k)) continue;
    let j = k + 3;
    while (sin[j] === ' ' || sin[j] === '\t') j++;
    let f = j;
    while (f < sin.length && !/[\s;&|()<>]/.test(sin[f])) f = /['"]/.test(sin[f]) || (sin[f] === '$' && sin[f + 1] === "'") ? finDeComillas(sin, sin[f] === '$' ? f : f) : f + 1;
    const palabra = sin.slice(j, f);
    // sin palabra (`<<<` y un `<`, otro operador o el fin) el shell no corre el comando: no hay programa que juzgar
    if (!palabra) continue;
    // la etapa que recibe el texto, y si no corre un intérprete, la primera de las que le siguen que sí
    const b = comandos.corte(f);
    const ini = etapaEn(sin, k);
    let propia = programaSinMirarElHereString(k, f, ini, b.k);
    if (propia === undefined) propia = lectorDePrograma(tokens(`${sin.slice(ini, k)} ${sin.slice(f, b.k)}`));
    const l = propia || (b.fin ? null : comandos.primerPrograma(b.k + 1));
    if (l) out.push({ ...l, cuerpo: tokens(palabra).join(' '), comillas: /^\$?'/.test(palabra) });
  }
  return out;
}

// Los programas que NO corren un texto que reciben. Es una lista de los que se sabe que no, y no de los que sí: las formas
// de correr un texto no se terminan de enumerar (un shell con otro nombre o escrito entre comillas, `$0`, `trap`, `su -c`,
// `ssh`, un intérprete que no estaba en la lista), así que lo que falta acá frena de más, nunca de menos. Sólo programas sin
// ninguna opción que corra un texto: `git` (`rebase -x`, `submodule foreach`, un alias con `!`), `gh` (`alias set`), `az` y
// `sort` (`--compress-program`) quedan afuera a propósito.
// `rm` borra, pero no corre texto: lo que lo frena es otra regla. Sin él, `rm -f viejo; cat >> informe.md <<'EOF'` con un
// texto que sólo nombra un comando frenaba como si lo corriera (A488, 3/12)
const NO_CORREN_TEXTO = new Set(['echo', 'printf', 'cat', 'tee', 'cd', 'pwd', 'ls', 'mkdir', 'touch', 'head', 'tail', 'wc', 'grep',
  'true', 'false', 'test', '[', 'uniq', 'cut', 'tr', 'date', 'sleep', 'jq', 'diff', 'rm']);
// lo que separa un comando del siguiente, y lo que abre uno adentro de otro (`$(…)`, comillas invertidas, `<(…)`, `>(…)`)
const ENTRE_COMANDOS = /\$\(|<\(|>\(|[;&|\n(){}`]/;

/**
 * ¿Algo en el comando puede correr un texto? Ante la duda, sí. Sólo dice que no cuando cada programa del comando está
 * escrito tal cual (sin comillas, barras ni `$`), es de `NO_CORREN_TEXTO`, no lleva variables asignadas delante (las
 * que cambian lo que corre un programa: `GIT_SSH_COMMAND=…`, `PAGER=…`) y no hay palabras de control (`if`, `then`,
 * `for`, `!`, `time`…). Los cuerpos de los heredocs no cuentan: el que va a un programa que corre texto ya está en su
 * renglón (`cat <<EOF | bash`). Una comilla invertida escapada falla cerrado: empareja mal las sustituciones.
 */
function ejecutaTexto(cmd, hondo = 0) {
  const s = sinHeredocs(String(cmd));
  if (/\\`/.test(s)) return true;
  // una sustitución corre aunque esté entre comillas dobles (`echo "$(bash -c x)"`): se mira lo de adentro, también
  // la que está entre comillas simples (ahí no corre: mirarla frena de más, nunca de menos)
  if (hondo > 4) return true;
  for (const m of s.matchAll(/\$\(((?:[^()]|\([^()]*\))*)\)|`([^`]*)`/g)) {
    if (ejecutaTexto(m[1] !== undefined ? m[1] : m[2], hondo + 1)) return true;
  }
  const f = posicionesFueraDeComillas(s);
  // lo citado o escapado queda como `"`: una palabra con eso adentro no es un programa escrito tal cual
  let afuera = '';
  for (let i = 0; i < s.length; i++) afuera += f(i) ? s[i] : f.esComentario(i) ? ' ' : '"';
  // una redirección a un descriptor (`2>&1`, `>&2`, `<&0`, `&>` y `&>>`) no es el `&` que separa comandos: partido ahí,
  // el `1` de `2>&1` se leía como un programa y todo el comando como que corre texto
  afuera = afuera.replace(/\d*[<>]&(?:\d+|-)?|&>>?/g, (m) => ' '.repeat(m.length));
  for (const tramo of afuera.split(ENTRE_COMANDOS)) {
    const palabras = tramo.trim().split(/\s+/).filter(Boolean);
    let k = 0;
    while (k < palabras.length && /^[A-Za-z_]\w*=/.test(palabras[k])) k++;   // las asignaciones de delante
    if (k >= palabras.length) continue;                                       // sólo asignaciones, o vacío
    if (k > 0) return true;                                                   // una variable que el programa lee
    const programa = /^[^<>]*/.exec(palabras[k])[0];
    if (!/^[A-Za-z0-9._[-]+$/.test(programa) || !NO_CORREN_TEXTO.has(programa)) return true;
  }
  return false;
}

/** El contenido de cada texto entre comillas del comando (`'…'`, `"…"`, `$'…'` con sus escapes de comilla y barra). */
function citados(cmd) {
  // fuera de los cuerpos de los heredocs: el de `git commit -m "$(cat <<'EOF' … EOF)"` es el mensaje que imprime `cat`,
  // no un comando; el que va a un shell queda entero (`salvoShell`), y los demás caminos de un cuerpo a un programa los
  // mira cada freno con su propio lector de heredocs
  const s = sinHeredocs(String(cmd), { salvoShell: true });
  const tal = textosEntreComillas(s).filter((t) => t.trim());
  // un apóstrofo suelto en un comentario (`# don't`) no abre una cita, y el lector de arriba no lo sabe: empareja mal y
  // deja fuera el texto que sigue (el que corre un `ssh`). Se lee también sin los comentarios, y valen los textos de las
  // lecturas: nunca se pierde uno de los de antes. Lo mismo con el comentario de bloque de PowerShell (`<# don't #>`)
  const lecturas = new Set([sinComentariosDeRenglon(s), sinComentariosDeRenglon(sinComentariosDeBloque(s))]);
  lecturas.delete(s);
  if (!lecturas.size) return tal;
  const todos = new Set(tal);
  for (const l of lecturas) for (const t of textosEntreComillas(l)) if (t.trim()) todos.add(t);
  return [...todos];
}

// El texto con los comentarios (`# …` hasta el fin del renglón) en blanco
function sinComentariosDeRenglon(s) {
  const f = posicionesFueraDeComillas(s);
  let out = '';
  for (let i = 0; i < s.length; i++) out += f.esComentario(i) ? ' ' : s[i];
  return out;
}

// El texto con los comentarios de bloque de PowerShell (`<# … #>`) en blanco. Uno que no cierra queda como está. No mira
// las comillas: un apóstrofo de adentro del bloque las tendría mal contadas, y esta lectura sólo suma textos
function sinComentariosDeBloque(s) {
  let out = '';
  let i = 0;
  for (;;) {
    const abre = s.indexOf('<#', i);
    const cierra = abre < 0 ? -1 : s.indexOf('#>', abre + 2);
    if (cierra < 0) return out + s.slice(i);
    out += s.slice(i, abre) + s.slice(abre, cierra + 2).replace(/[^\n]/g, ' ');
    i = cierra + 2;
  }
}

// Lo que el `.` de una expresión regular no cruza: una barra seguida de uno de éstos no escapa nada
const FIN_DE_LINEA = new Set(['\n', '\r', '\u2028', '\u2029']);

/**
 * Lee una cita con escapes de barra (`"…"` o `$'…'`) cuyo contenido empieza en `desde`, como
 * `(?:\\.|[^<cierre>\\])*<cierre>`: `{ contenido, fin }`, o `{ corte }` con el lugar donde la lectura no pudo seguir (el
 * final del texto, o una barra al final o seguida de un salto de línea).
 */
function citaConEscapes(s, desde, cierre) {
  for (let j = desde; j < s.length;) {
    if (s[j] === cierre) return { contenido: s.slice(desde, j), fin: j + 1 };
    if (s[j] !== '\\') { j++; continue; }
    if (j + 1 < s.length && !FIN_DE_LINEA.has(s[j + 1])) { j += 2; continue; }
    return { corte: j };
  }
  return { corte: s.length };
}

/**
 * Los textos entre comillas, en orden: los mismos que da
 * `/\$'((?:\\.|[^'\\])*)'|'([^']*)'|"((?:\\.|[^"\\])*)"/g`, sin crecer con el cuadrado del largo. Ante una comilla que no
 * cierra, la expresión recorría desde cada comilla siguiente. Acá, una forma que abrió y no cerró no se vuelve a probar
 * hasta el lugar donde se cortó su lectura: una comilla de esa forma antes del corte quedó adentro, escapada, y desde
 * ahí se lee igual hasta el mismo corte. Después del corte (una barra con un salto de línea) se prueba de nuevo.
 */
function textosEntreComillas(texto) {
  const s = String(texto);
  const out = [];
  // por forma (`$'`, `'`, `"`): hasta dónde se sabe que no cierra
  const sinCierreHasta = [-1, -1, -1];
  let i = 0;
  while (i < s.length) {
    let r = null;
    let f = -1;
    if (s[i] === '$' && s[i + 1] === "'" && i > sinCierreHasta[0]) { f = 0; r = citaConEscapes(s, i + 2, "'"); }
    else if (s[i] === "'" && i > sinCierreHasta[1]) {
      f = 1;
      const k = s.indexOf("'", i + 1);
      r = k < 0 ? { corte: s.length } : { contenido: s.slice(i + 1, k), fin: k + 1 };
    } else if (s[i] === '"' && i > sinCierreHasta[2]) { f = 2; r = citaConEscapes(s, i + 1, '"'); }
    if (r && r.fin !== undefined) {
      out.push(f === 0 ? r.contenido.replace(/\\(['\\])/g, '$1') : f === 1 ? r.contenido : r.contenido.replace(/\\(["\\$`])/g, '$1'));
      i = r.fin;
      continue;
    }
    if (r) sinCierreHasta[f] = r.corte;
    i++;
  }
  return out;
}

// El especificador de un `%…` de printf: marcas, ancho, precisión y letra. El ancho no empieza con 0: ese 0 es una marca,
// y con las dos lecturas posibles una tira de ceros crecía con el cuadrado del largo. Dice lo mismo que
// `/^[-+ #0]*(?:\d+|\*)?(?:\.(?:\d+|\*))?[a-zA-Z]/` sobre el texto desde ese lugar.
const ESPECIFICADOR_PRINTF = /[-+ #0]*(?:[1-9]\d*|\*)?(?:\.(?:\d+|\*))?[a-zA-Z]/y;

/** Cuántos caracteres ocupa el especificador de printf que empieza en `desde` (lo que sigue al `%`); 0 si no hay. */
function largoDeEspecificadorPrintf(fmt, desde) {
  ESPECIFICADOR_PRINTF.lastIndex = desde;
  const m = ESPECIFICADOR_PRINTF.exec(String(fmt));
  return m ? m[0].length : 0;
}

/** El texto sin las barras del final: lo mismo que `.replace(/\/+$/, '')`, sin probar desde cada barra de una tira larga. */
function sinBarrasFinales(texto) {
  const s = String(texto);
  let j = s.length;
  while (j > 0 && s[j - 1] === '/') j--;
  return s.slice(0, j);
}

/**
 * ¿Cada posición del texto está fuera de comillas? Con las reglas de la terminal: entre comillas simples nada escapa,
 * entre dobles la barra escapa, fuera la barra escapa el carácter que sigue y `$'…'` deja escapar su comilla.
 */
function posicionesFueraDeComillas(texto) {
  const s = String(texto);
  const adentro = new Uint8Array(s.length + 2);
  const comentario = [];
  let conComentario = false;
  let q = null;
  let invertidas = false;                                    // adentro de `…` (comillas invertidas) de este nivel
  // adentro de `${…}` un `#` no es comentario; entre comillas dobles, `$(…)`, `${…}` y las comillas invertidas se
  // saltean enteros (sus comillas abren otro texto, no cierran el de afuera)
  const cierres = /\$[({]/.test(s) ? mapaDeCierres(s) : null;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      adentro[i] = 1;
      if (q === "'") { if (c === "'") q = null; continue; }
      if (c === '\\') { adentro[i + 1] = 1; i++; continue; }
      if (q === '"') {
        const k = c === '$' && cierres && cierres.get(i + 1) > i ? cierres.get(i + 1) : c === '`' ? finDeSustitucion(s, i) - 1 : -1;
        if (k > i) { adentro.fill(1, i, k + 1); i = k; continue; }
      }
      if (c === (q === "$'" ? "'" : '"')) q = null;
      continue;
    }
    if (c === '\\') { adentro[i + 1] = 1; i++; continue; }
    if (c === '`') { invertidas = !invertidas; continue; }
    if (c === '$' && s[i + 1] === '{' && cierres && cierres.get(i + 1) > i) { i = cierres.get(i + 1); continue; }
    // un comentario (`#` al empezar una palabra) llega hasta el fin del renglón: una comilla adentro no abre nada.
    // Empieza una palabra después de un blanco del shell (espacio, tab o salto, no escapado ni un `\r`), de `;&|(` y de
    // la comilla invertida que abre. Pegado a un `)` es parte de la palabra (`$(date)#b`, `<(echo a)#b`), y pegado a la
    // comilla invertida que cierra, también (`echo \`a\`#x; git push`). Adentro de comillas invertidas termina en la que
    // cierra: `echo \`a # x\`; git commit` corre el commit
    // (tras un `(` sólo si abre una subshell en posición de comando o es el de un `$(`: en `*(#qN)` o `ls (#i)*.md`, los
    // calificadores de zsh, es parte de la palabra; T-1010)
    const trasParentesis = s[i - 1] === '(' && (s[i - 2] === '$' || atCommandPosition(s, i - 1));
    if (c === '#' && (i === 0 || ((/[ \t\n;&|]/.test(s[i - 1]) || trasParentesis || (s[i - 1] === '`' && invertidas)) && !isEscaped(s, i - 1)))) {
      while (i < s.length && s[i] !== '\n' && !(invertidas && s[i] === '`')) { adentro[i] = 1; comentario[i] = true; conComentario = true; i++; }
      i--;
      continue;
    }
    // `$$` es el número del proceso: la comilla que lo siga es simple común, no `$'…'`
    if (c === '$' && s[i + 1] === '$') { i++; continue; }
    if (c === '$' && s[i + 1] === "'") { adentro[i] = 1; adentro[i + 1] = 1; q = "$'"; i++; continue; }
    if (c === "'" || c === '"') { adentro[i] = 1; q = c; }
  }
  const f = (i) => adentro[i] !== 1;
  f.esComentario = (i) => comentario[i] === true;
  f.conComentario = conComentario;
  return f;
}

// ── 7. la lectura del comando entero: qué corre, qué es texto, qué escribe y qué corre de lo escrito (U1b) ──────────
//
// POR QUÉ EXISTE (12/12, plan de unificación U1b): al menos diez frenos leían el comando cada uno a su manera, y el mismo
// error volvía en otro freno (unas 65 fichas en dos semanas). Son dos errores de siempre: leer como comando lo que es
// texto (un heredoc que va a un archivo, lo que imprime un printf, un comentario) y no seguir lo que sí corre (un guion
// escrito y corrido, `bash -c`, `eval`, `xargs`, una variable). `leerComando` contesta las dos cosas una vez, para todos.
// Sólo lee: no decide nada. Cada freno decide con lo que lee acá, y pasa a usarla de a uno, primero en sombra. Los casos
// que tiene que pasar son la tabla de las fichas, en la prueba del lector común.
//
// QUÉ DEVUELVE `leerComando(cmd, { cwd, home, env, seguirLoEscrito })`:
//   · `comandos`: cada comando simple que corre, `{ programa, palabras, via, carpeta }`. `palabras` son las del shell,
//     sin comillas y con las variables del propio comando (una que no se sabe queda `null` en `palabras` y su patrón en
//     `patrones`). `via` dice por dónde llega a correr: 'directo', 'sustitucion' (`$(…)`, comillas invertidas, `<(…)`),
//     'bash -c', 'eval', 'heredoc' (el cuerpo que lee un shell), 'entrada' (lo que le llega a un shell por la tubería o
//     por `<`), 'xargs', 'find -exec', 'ssh', 'watch', 'su -c', 'trap' y 'escrito' (lo que se escribió a un archivo y
//     el mismo comando corre después). `carpeta`: donde corre, si se sabe (`cd` escrito tal cual), o null.
//     `carpetaSiSale`: donde corre si cada `cd` de antes salió (`cd x; …` y adentro de un grupo, donde `carpeta` queda
//     null); un subshell y el cuerpo de una función no la cambian para lo que sigue. null si un `cd` va a un lugar que
//     no se sabe.
//     `crudas`: las palabras del comando simple tal como están escritas, sin expandir (con sus comillas, sin las
//     redirecciones ni las asignaciones de adelante); `asignaciones`: las de adelante (`A=1 B=2 cmd`), `{ nombre, valor }`
//     con el valor escrito. `porTuberia`: recibe por `|` o `|&` la salida de la etapa anterior. `heredoc`: el cuerpo del
//     heredoc que recibe por la entrada, si recibe uno. `crudaDe`: lo escrito de cada palabra, al lado de `palabras`
//     (una llave que da varias palabras repite su escrita), o null si un envoltorio armó palabras nuevas. `hondo`: cuántos
//     textos hay entre el comando de arriba y éste (0 arriba; uno más por cada sustitución, `bash -c`, `eval`…). `paso`: su orden entre los comandos, las escrituras y lo
//     corrido (una redirección del comando va después de él y antes del comando siguiente). Un comando que sale de
//     otro (`xargs`, `find -exec`, `docker exec`) lleva las tres del que lo lanza.
//   · `textos`: lo que NO corre aunque parezca un comando: el cuerpo de un heredoc que va a un archivo o a un programa
//     que no es un shell, lo que imprimen echo y printf, y el código de un intérprete (`python3 -c '…'`).
//   · `escrituras`: los archivos que escribe, `{ ruta, nombre, patron, como, texto }`: `ruta` absoluta y canónica
//     (`/private/tmp` es `/tmp`) o null si no se sabe, `nombre` como está escrito, `como` el operador o el programa
//     (`>`, `>>`, `tee`, `cp`, `mv`, `sed -i`…) y `texto` lo escrito si se sabe (un heredoc, un echo, un printf).
//     `crudo`: la palabra como está escrita (con sus comillas y sus variables sin expandir), o null si no se sabe: un
//     freno que expande las variables a su manera la lee de ahí. Los lugares de `corridos` y `copias` también la traen.
//     `adentro: true`: lo leyó en un texto que corre otro shell (`bash -c`, `eval`, un heredoc o la entrada de un shell,
//     `ssh`…; todas las vías menos 'directo' y 'sustitucion'), donde la carpeta puede ser otra. También en `corridos`,
//     `copias` y `comandos`; sin el campo, no.
//     Una redirección trae además `cruda`: su destino tal como se escribió, con comillas y variables.
//   · `corridos`: los archivos que corre como programa, `{ ruta, nombre, patron, como, porShell }` (y `interprete`, el
//     nombre del intérprete que lo corre, cuando se sabe).
//   · `copias`: `cp`, `mv`, `install` y `ln`, `{ desde: [...], hasta, como }`, con sus rutas como en `escrituras`.
//     `conT: true`: la carpeta de destino vino por `-t` (`--target-directory`).
//   · `escritoYCorrido`: los archivos que el comando escribe y después corre, siguiendo un `mv` o un `cp` del medio y
//     la misma carpeta nombrada como `/tmp` o `/private/tmp`: `{ ruta, nombre, escritura, corrido }`. Las rutas se
//     comparan sin mayúsculas (el disco de la Mac no las distingue), y un comodín en lo corrido (`bash /tmp/*.sh`)
//     alcanza lo escrito que calza. Cada escritura que puede ser el archivo va aparte (con `>>`, todas cuentan). Lo
//     corrido que no se sabe cuál archivo es (`bash "$F"`) va con cada escritura de antes y `dudoso: true`: cada freno
//     decide qué hace con esa duda. Un grupo o un subshell redirigido (`{ echo a; echo b; } > x`) escribe lo que
//     imprimieron los de adentro.
//     Con `seguirLoEscrito: false`, lo escrito no se lee como comandos: `escritoYCorrido` lo nombra igual (para un freno
//     que todavía no decide con eso).
//   · `etapasPorTuberia`: cada etapa que recibe por `|` o `|&` la salida de la anterior, `{ texto, via }`, con su texto
//     como está escrito (con sus redirecciones y asignaciones de adelante). Trae también la que no es un comando simple
//     (`| { …; }`, `| while …`, `| for …`, `| case …`), que no deja un comando con `porTuberia`.
//   · `dudas`: lo que no se pudo leer (una variable que el comando no define donde va un programa o un texto que corre,
//     una comilla o un heredoc sin cerrar). Un freno trata una duda como «no sé», nunca como «nada». Un texto que corre
//     un shell y lleva algo que no se sabe (`bash -c "az … $T"`, `echo "… $T" | sh`, `env -S`, `eval`) da la duda y se
//     lee igual: lo que se sabe, y lo que no como palabra desconocida.
//     `dudasDeLoEscrito`: las que salen sólo de leer lo escrito y corrido (un freno que no lo lee no las cuenta).
//     `comandosDeArriba`: cuántos de `comandos` salen del comando mismo; los que siguen salen de leer lo escrito y
//     corrido (también lo que corren sus sustituciones).
//   · `formasSinLeer`: las formas de la lista cerrada `FORMAS_SIN_LEER` que el comando usa, `{ forma, tramo }` por
//     aparición (sección 7b). No reemplaza a las dudas: un freno que ve una en un comando que nombra algo protegido
//     contesta «no sé».
// No ejecuta nada ni mira el disco.

const LECTURA_MAX_HONDO = 6;
const MARCA_DE_HEREDOC = /^__HEREDOC__(\d+)__$/;
const CARPETAS_PRIVADAS = /^\/private(?=\/(?:tmp|var|etc)(?:\/|$))/;
// los que corren otro programa con sus palabras: el nombre, y las opciones suyas que llevan el valor aparte
const ENVOLTORIOS = new Map([
  ['sudo', ['-u', '-g', '-C', '-D', '-h', '-p', '-r', '-R', '-t', '-U', '-T', '--user', '--group', '--chdir', '--host', '--prompt']],
  ['doas', ['-u', '-C']], ['env', ['-u', '-C', '--unset', '--chdir']], ['time', ['-f', '-o', '--format', '--output']],
  ['nohup', []], ['nice', ['-n', '--adjustment']], ['ionice', ['-c', '-n', '--class']], ['command', []],
  ['builtin', []], ['exec', ['-a']], ['timeout', ['-s', '-k', '--signal', '--kill-after']], ['gtimeout', ['-s', '-k']], ['caffeinate', ['-t', '-w']],
  ['stdbuf', ['-i', '-o', '-e', '--input', '--output', '--error']], ['unbuffer', []], ['chronic', []], ['arch', []],
  ['setsid', []], ['pkexec', ['--user']], ['runuser', ['-u', '-g', '--user', '--group']], ['unshare', []], ['busybox', []], ['toybox', []],
  ['flock', ['-w', '-E', '--timeout', '--conflict-exit-code']], ['chroot', ['--groups']],
].map(([p, o]) => [p, new Set(o)]));
// las palabras de control que el lector de comandos simples deja como programa
const NO_SON_PROGRAMAS = new Set(['for', 'select', 'case', 'esac', 'fi', 'done', 'in', 'function', '{', '}', 'then', 'do', 'else', 'elif', 'if', 'while', 'until', '!', '[[', ']]']);
const INTERPRETES = /^(?:python(?:\d+(?:\.\d+)*)?|pypy\d*|ipython\d*|py|node|nodejs|bun|deno|perl|ruby|irb|php|osascript|pwsh|powershell|tsx|ts-node|Rscript|rscript|lua|luajit|julia|raku|elixir|swift|groovy|jshell|expect|tclsh|awk|gawk|mawk|nawk)$/;
// las opciones de un intérprete que llevan su valor aparte (`python3 -X dev`, `node -r x`); las de un lanzador, aparte
// (`uv run --with pkg`): `-w` y `-p` de un lanzador no son los de perl o ruby
const OPCIONES_CON_VALOR_DE_INTERPRETE = new Set(['-W', '-X', '-r', '--require', '--import', '--loader',
  '--experimental-loader', '--env-file', '-ExecutionPolicy', '-WorkingDirectory', '-Version']);
const OPCIONES_CON_VALOR_DE_LANZADOR = new Set([...OPCIONES_CON_VALOR_DE_INTERPRETE, '--with', '-w', '--with-requirements',
  '-p', '--python', '--project', '--directory', '--group', '--extra', '--config']);
const CODIGO_EN_ARGUMENTO = /^(?:-[A-Za-z]*[ceE]|--eval|--print|-m|-Command|-EncodedCommand)$/;
const LANZADORES = new Set(['uv', 'deno', 'bun', 'poetry', 'pipenv']);
// los shells que lee el lector común: los de siempre y los de sistemas chicos (`ash`, `mksh`, el de busybox o toybox…)
const SHELLS_DEL_LECTOR = new Set([...SHELLS, 'ash', 'mksh', 'lksh', 'pdksh', 'oksh', 'loksh', 'posh', 'yash', 'hush', 'rbash', 'bosh', 'csh', 'tcsh']);
// el archivo que es la entrada misma: `bash /dev/stdin <<< "…"` corre lo que le llega
const ES_LA_ENTRADA = /^\/(?:dev\/stdin|dev\/fd\/0|proc\/self\/fd\/0)$/;
const PAQUETES = new Set(['npx', 'bunx', 'pnpx']);

/**
 * El nombre con el que el lector decide qué programa es: sin `.exe`, y en minúsculas si traía `.exe` o si en minúsculas
 * es uno que conoce (`BASH -c`, `GIT push`: en macOS y en Windows es el mismo programa).
 */
function programaComun(p) {
  let base = nombreDePrograma(p);
  if (/^[A-Za-z]:\\|\\[^\\]+\.exe$/i.test(base)) base = base.replace(/^.*\\/, '');
  const sinExe = base.replace(/\.exe$/i, '');
  const minus = sinExe.toLowerCase();
  if (sinExe !== base) return minus;
  if (minus !== sinExe && (SHELLS_DEL_LECTOR.has(minus) || ENVOLTORIOS.has(minus) || LANZADORES_DE_COMANDO.has(minus)
    || ['git', 'gh', 'az', 'cmd', 'pwsh', 'powershell', 'ssh', 'sudo', 'eval', 'xargs'].includes(minus))) return minus;
  return sinExe;
}

/** El nombre de un programa, sin su carpeta (`/usr/bin/env` es `env`). */
function nombreDePrograma(p) { return String(p || '').replace(/^.*\//, ''); }

// una ruta con la unidad de Windows: una letra, dos puntos y una barra (`C:\…`, `C:/…`)
const UNIDAD_DE_WINDOWS = /^[A-Za-z]:[\\/]/;

/**
 * Una ruta canónica: absoluta, sin `.` ni `..`, y `/private/tmp` como `/tmp` (en macOS son la misma carpeta).
 * `plataforma`: con `win32`, una ruta con unidad, o una relativa sobre una carpeta con unidad, sale `C:/a/b` (ver
 * `rutaConUnidad`); las demás salen como en las otras plataformas.
 */
function rutaCanonica(nombre, carpeta, home, plataforma) {
  if (plataforma === 'win32') {
    const conUnidad = rutaConUnidad(nombre, carpeta, home);
    if (conUnidad !== undefined) return conUnidad;
  }
  let r = String(nombre).replace(/^~(?=\/|$)/, home);
  if (!r.startsWith('/')) {
    if (!carpeta) return null;
    r = `${carpeta}/${r}`;
  }
  const partes = [];
  for (const p of r.split('/')) {
    if (!p || p === '.') continue;
    if (p === '..') partes.pop(); else partes.push(p);
  }
  return `/${partes.join('/')}`.replace(CARPETAS_PRIVADAS, '');
}

/**
 * En Windows, la ruta canónica de lo que tiene unidad: `C:/a/b`, con la unidad en mayúscula, barras `/` y sin `.` ni
 * `..` (un `..` no saca la unidad: `cd ..` desde `C:/` queda en `C:/`). Es una palabra con unidad, o una relativa sobre
 * una carpeta con unidad (la del evento llega así: `C:\u\repo`). Sobre esa carpeta, `\x` es la raíz de su unidad,
 * `\\servidor\x` no se sabe (null), y `C:x` se une como cualquier relativa, igual que en las otras plataformas (no puede
 * existir en el disco). `~` es la casa antes de mirar la unidad.
 * `undefined`: sale como en las otras plataformas. Es la forma de Git Bash (`/c/…`, `/tmp/…`), una relativa sobre una
 * carpeta en esa forma, y todo lo que se lee sin carpeta (tras un `cd` que puede no haber corrido): sin carpeta, una
 * palabra con unidad queda sin ruta y se compara por el nombre, como en las otras plataformas.
 */
function rutaConUnidad(nombre, carpeta, home) {
  if (!carpeta) return undefined;
  const r = String(nombre).replace(/^~(?=[\\/]|$)/, () => String(home));
  if (r.startsWith('/')) return undefined;
  let unidad;
  let resto;
  if (UNIDAD_DE_WINDOWS.test(r)) {
    unidad = r[0];
    resto = r.slice(2);
  } else {
    if (!UNIDAD_DE_WINDOWS.test(String(carpeta))) return undefined;
    // `\\servidor\x` es una carpeta de otro equipo: no se sabe
    if (r.startsWith('\\\\')) return null;
    unidad = String(carpeta)[0];
    // `\x` es la raíz de la unidad de la carpeta
    resto = r.startsWith('\\') ? r : `${String(carpeta).slice(2)}/${r}`;
  }
  const partes = [];
  for (const p of resto.split(/[\\/]/)) {
    if (!p || p === '.') continue;
    if (p === '..') partes.pop(); else partes.push(p);
  }
  return `${unidad.toUpperCase()}:/${partes.join('/')}`;
}

/** ¿El lugar tiene una ruta con la unidad de Windows? */
const conUnidad = (x) => !!(x && x.ruta && UNIDAD_DE_WINDOWS.test(String(x.ruta)));
/**
 * El lugar para la segunda comparación: sin su ruta con unidad (se compara por el nombre, como cuando la carpeta no se
 * sabe), y con las barras de Windows del nombre (`sub\l`, `C:\x\c.sh`) pasadas a `/`, para que su último tramo sea el del
 * archivo. Las barras se pasan en los dos lados.
 */
const sinUnidad = (x) => ({ ...x, ruta: conUnidad(x) ? null : x.ruta, nombre: x.nombre == null ? x.nombre : String(x.nombre).replace(/\\/g, '/') });
/**
 * En Windows, dos lugares son el mismo con la comparación de siempre, o, si alguno tiene una ruta con unidad, también
 * con la de siempre sin esa ruta (por el nombre). El mismo archivo se escribe `C:/x/c.sh`, `/c/x/c.sh` o `/tmp/c.sh` (la
 * temporal, con un nombre corto que no se puede unir): emparejarlos de más sólo frena de más.
 */
const conLaUnidadTambien = (igual) => (a, b) => igual(a, b) || ((conUnidad(a) || conUnidad(b)) && igual(sinUnidad(a), sinUnidad(b)));

/**
 * Una palabra cruda como la arma el shell: `{ textos, patron, conocida }`. `textos`: las palabras que salen (una llave
 * da varias: `x{,.bak}`); `conocida`: no hay nada sin resolver. Una variable sin comillas con blancos se lee como la parte
 * bash: `P='bash x.sh'; $P` es `bash` y `x.sh`.
 */
function palabraDelShell(raw, est) {
  // una palabra de letras comunes queda tal cual: el `#` del medio (`issue#12`, `http://x/#a`) es una letra para bash, y
  // sólo zsh con una opción que nadie prende lo toma por comodín
  if (/^[A-Za-z0-9_./:#@%+,=-]+$/.test(raw) && !/^#/.test(raw)) return { textos: [raw], patron: raw, conocida: true };
  let r = null;
  try { r = expandWord(raw, est.ctx); } catch { r = null; }
  if (!r || !r.patterns.length) return { textos: [null], patron: '*', conocida: false };
  if (r.unknown || r.undecidable) {
    const parcial = r.unknown && !r.undecidable && r.patterns.length === 1 ? conDesconocidos(r.patterns[0]) : null;
    return { textos: [null], patron: r.patterns[0], conocida: false, parcial, varios: r.patterns.length > 1 };
  }
  let pats = r.patterns;
  if (pats.length > 1) {
    const enteras = pats.filter((p) => /\s/.test(p));
    const partes = pats.filter((p) => !/\s/.test(p));
    if (enteras.length && enteras.every((e) => e.split(/\s+/).filter(Boolean).every((x) => partes.includes(x)))) pats = partes;
  }
  return { textos: pats.map((p) => (patternIsLiteral(p) ? patternToLiteral(p) : p)), patron: pats.join(' '), conocida: true };
}

/**
 * El texto de una palabra que no se sabe entera, para leerlo como comandos: lo que se sabe tal cual, y cada parte que no
 * se sabe (el `*` sin barra del patrón) con la marca de «no sé», que el lector vuelve a leer como palabra desconocida
 * (`bash -c "az … $T"` lee `az … <no sé>`). Quien lo lee anota igual la duda: lo que no se sabe puede traer un `;`.
 */
function conDesconocidos(patron) {
  let out = '';
  for (let i = 0; i < patron.length; i++) {
    const c = patron[i];
    if (c === '\\' && i + 1 < patron.length) { out += patron[++i]; continue; }
    out += c === '*' ? DESCONOCIDO : c;
  }
  return out.replace(new RegExp(DESCONOCIDO, 'g'), '').trim() ? out : null;
}

/**
 * La carpeta de un programa por su ruta, cuando la carpeta no se sabe y el nombre sí: `"$D/x.sh"` es `x.sh`. Sólo si lo
 * que no se sabe va entre comillas dobles (sin comillas, una variable con blancos parte la palabra) y el nombre no lleva
 * comodines. Si no, null.
 */
function nombreVisible(crudo, patron) {
  const raw = String(crudo || '');
  if (/^[A-Za-z_][A-Za-z0-9_]*(?:\[[^\]]*\])?\+?=/.test(raw)) return null;   // `HOME="$L/home"`: una asignación
  let q = null;
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    if (q === "'") { if (c === "'") q = null; continue; }
    if (c === '\\') { i++; continue; }
    if (q === '"') { if (c === '"') q = null; continue; }
    if (c === "'" || c === '"') { q = c; continue; }
    if (c === '$' || c === '`' || c === '*' || c === '?' || c === '[' || c === '{' || c === '~') return null;
  }
  if (q !== null) return null;
  const m = /\/((?:[^/*?[\]\\]|\\.)+)$/.exec(String(patron || ''));
  if (!m) return null;
  const nombre = patternToLiteral(m[1]);
  return nombre === '.' || nombre === '..' ? null : nombre;
}

/**
 * Las sentencias de un `pwsh -Command` que corren algo, para leerlas como comandos: sin la asignación de adelante
 * (`$e = git push` corre `git push`) y sin las expresiones (`$e=$null`, `$ok = $true`, `[IO.File]::Exists(x)`,
 * `"total: " + $n`), que en PowerShell no corren un programa y leídas como bash serían un programa que no se sabe. De una
 * expresión con tubería (`$e | Select -First 3`) quedan las etapas de después, que sí son comandos.
 */
/**
 * `Start-Process [-FilePath] prog [-ArgumentList] a,b …` como el comando que lanza (`prog a b`), con las palabras como
 * están escritas. null si no se encuentra el programa.
 */
function programaDeStartProcess(p) {
  const t = String(p).match(/(?:'[^']*'|"[^"]*"|[^\s'"])+/g) || [];
  for (let i = 0; i < t.length - 1; i++) while (/,$/.test(t[i]) && i + 1 < t.length) t.splice(i, 2, t[i] + t[i + 1]);
  const conValor = /^-(?:WorkingDirectory|Verb|RedirectStandard(?:Output|Error|Input)|WindowStyle|Credential|Environment)$/i;
  let prog = null;
  let args = null;
  for (let i = 1; i < t.length; i++) {
    const x = t[i];
    if (/^-FilePath$/i.test(x)) { prog = t[++i]; continue; }
    if (/^-(?:ArgumentList|Args)$/i.test(x)) { args = t[++i]; continue; }
    if (conValor.test(x)) { i++; continue; }
    if (/^-\w/.test(x)) continue;
    if (prog === null) prog = x; else if (args === null) args = x;
  }
  if (!prog) return null;
  const lista = args ? args.match(/(?:'[^']*'|"[^"]*"|[^,'"])+/g) || [] : [];
  return [prog.replace(/\\/g, '/'), ...lista.map((x) => x.trim()).filter(Boolean)].join(' ');
}

function comandosDePowerShell(texto, hondo = 0) {
  const t = String(texto);
  const f = posicionesFueraDeComillas(t);
  const partes = [];
  let desde = 0;
  for (let i = 0; i <= t.length; i++) {
    if (i === t.length || ((t[i] === ';' || t[i] === '\n') && f(i))) { partes.push(t.slice(desde, i)); desde = i + 1; }
  }
  const ASIGNA = /^\s*(?:\[[\w.]+(?:\[[\w.,\s]*\])?\]\s*)*\$[\w:]+(?:\.\w+|\[[^\]]*\])*(?:\s*,\s*\$[\w:]+(?:\.\w+|\[[^\]]*\])*)*\s*(?:[-+*/%]|\?\?)?=(?!=)\s*/;
  const EXPRESION = /^\s*(?:[[$('"@]|-?\d+(?:\.\d+)?(?![\w.]))/;
  const out = [];
  for (const p0 of partes) {
    let p = p0.replace(ASIGNA, '');
    // `& git push`, `& 'git' push`, `& $g push`: el operador de llamada. Lo que sigue es un comando aunque empiece
    // con comillas o con una variable (que el lector de shell lee como «no se sabe»)
    const llamada = /^\s*&\s*/.test(p);
    if (llamada) p = p.replace(/^\s*&\s*/, '').replace(/^(['"])([^'"]*)\1/, (m, q, x) => `${q}${x.replace(/\\/g, '/')}${q}`);
    // `iex 'texto'` / `Invoke-Expression "texto"`: corre el texto
    const iex = /^\s*(?:iex|Invoke-Expression)\s+(?:-Command\s+)?(?:'([^']*)'|"([^"$`]*)")\s*$/i.exec(p);
    if (iex && hondo < 6) { out.push(comandosDePowerShell(iex[1] !== undefined ? iex[1] : iex[2], hondo + 1)); continue; }
    // `Start-Process git -ArgumentList 'push'`: el programa que lanza
    if (/^\s*(?:Start-Process|saps|start)\s/i.test(p)) { const lanza = programaDeStartProcess(p); if (lanza !== null) p = lanza; }
    // lo de adentro de un bloque `{ … }` (Invoke-Command, Start-Job, ForEach-Object, if…) también corre
    if (hondo < 6) {
      let simpleB = false;
      for (let i = 0; i < p.length; i++) {
        if (p[i] === "'") { simpleB = !simpleB; continue; }
        if (simpleB || p[i] !== '{') continue;
        const k = cierreDe(p, i);
        if (k <= i) continue;
        const adentro = comandosDePowerShell(p.slice(i + 1, k), hondo + 1);
        if (adentro.trim()) out.push(adentro);
        i = k;
      }
    }
    if (llamada || !EXPRESION.test(p)) { if (p.trim()) out.push(p); continue; }
    // lo que corre adentro: cada `( … )` y `$( … )` (también entre comillas dobles), fuera de comillas simples
    let simple = false;
    for (let i = 0; i < p.length && hondo < 6; i++) {
      if (p[i] === "'") { simple = !simple; continue; }
      if (simple || p[i] !== '(') continue;
      const k = cierreDe(p, i);
      if (k <= i) continue;
      const adentro = comandosDePowerShell(p.slice(i + 1, k), hondo + 1);
      if (adentro.trim()) out.push(adentro);
      i = k;
    }
    // y de una tubería, las etapas de después
    const fp = posicionesFueraDeComillas(p);
    for (let i = 0; i < p.length; i++) if (p[i] === '|' && p[i + 1] !== '|' && p[i - 1] !== '|' && fp(i)) { out.push(p.slice(i + 1)); break; }
  }
  return out.filter((x) => x.trim()).join('\n');
}

/**
 * Si la palabra cruda es SÓLO una sustitución que lee archivos (`"$(cat x)"`, `` `cat x` ``, `<(cat x)`, `$(< x)`), los
 * archivos que lee: lo que corre quien recibe esa palabra como texto (`eval`, `bash -c`, `source`). Si no, null.
 */
function archivosDeUnaSustitucion(raw, est, soloDeProceso) {
  const s = String(raw).replace(/^"([\s\S]*)"$/, '$1');
  let adentro = null;
  // `bash $(cat x)` corre el guion cuya RUTA imprime `cat x`, no el contenido de x: ahí sólo vale `<(…)`
  if (soloDeProceso && !/^[<>]\(/.test(s)) return null;
  if (/^\$\(/.test(s) && cierreDe(s, 1) === s.length - 1) adentro = s.slice(2, -1);
  else if (/^[<>]\(/.test(s) && cierreDe(s, 1) === s.length - 1) adentro = s.slice(2, -1);
  else if (/^`[^`]*`$/.test(s)) adentro = s.slice(1, -1);
  if (adentro === null) return null;
  const segs = lex(adentro);
  if (segs.length !== 1) return null;
  const p = parseSimpleCommand(segs[0].texto);
  const entrada = p.redirections.filter((x) => x.op === '<' && x.target);
  if (!p.words.length && entrada.length) return entrada.map((x) => x.target);
  if (p.words.length && nombreDePrograma(palabraDelShell(p.words[0], est).textos[0]) === 'cat') {
    const archivos = p.words.slice(1).filter((w) => !/^-/.test(w));
    // `"$(cat <<'E' … E)"`: lo que lee `cat` es el cuerpo del heredoc (su marca), no un archivo
    const marca = archivos.length === 1 ? MARCA_DE_HEREDOC.exec(archivos[0]) : null;
    if (marca) return { heredoc: Number(marca[1]) };
    return archivos.length ? archivos : null;
  }
  return null;
}

/**
 * El programa de un comando disfrazado con expansiones que pueden quedar en nada (`cp$x`, `/bin/cp$(:/ )`, `cp\`\``,
 * `$(:>/dev/null)/bin/cp`, `${x#>}/bin/cp`) o con el `=` de zsh (`=cp`, la ruta del programa): sin ellas, el nombre que
 * queda. Del lado seguro, se lee como ese programa. `k`: dónde está la palabra del programa entre las crudas.
 */
function conProgramaSinDisfraz(w, crudas, k) {
  if (w[0] !== null && !/^=[\w.+-]+$/.test(String(w[0]))) return w;
  if (w[0] !== null) return [String(w[0]).slice(1), ...w.slice(1)];
  const crudo = crudas[k] ? String(crudas[k].raw) : '';
  let t = '';
  let variable = false;
  for (let i = 0; i < crudo.length; i++) {
    const c = crudo[i];
    if (c === '`') { const f = crudo.indexOf('`', i + 1); if (f < 0) return w; i = f; continue; }
    if (c === '$' && (crudo[i + 1] === '(' || crudo[i + 1] === '{')) {
      const [abre, cierra] = crudo[i + 1] === '(' ? ['(', ')'] : ['{', '}'];
      let hondo = 0;
      let j = i + 1;
      for (; j < crudo.length; j++) { if (crudo[j] === abre) hondo++; else if (crudo[j] === cierra && --hondo === 0) break; }
      if (j >= crudo.length) return w;
      if (abre === '{') variable = true;
      i = j;
      continue;
    }
    if (c === '$' && /[A-Za-z_]/.test(crudo[i + 1] || '')) { variable = true; while (/\w/.test(crudo[i + 1] || '')) i++; continue; }
    t += c;
  }
  // (con una variable, un nombre solo o en una carpeta del sistema: en `$D/x.sh` la variable puede ser la carpeta)
  return (variable ? /^(?:(?:\/usr)?(?:\/local)?\/s?bin\/)?[\w.+-]+$/ : /^[\w./+-]+$/).test(t) && /[A-Za-z]/.test(t) ? [t, ...w.slice(1)] : w;
}

/** `-iu` con `u` que lleva valor: las opciones cortas juntas cuya última letra se lleva la palabra siguiente (`sudo -iu root`). */
function conValorAlFinal(opcion, conValor) {
  const m = /^-([A-Za-z0-9]{2,})$/.exec(opcion);
  if (!m) return false;
  const letras = [...m[1]];
  const k = letras.findIndex((l) => conValor.has(`-${l}`));
  return k === letras.length - 1;
}

/**
 * Las palabras sin los envoltorios de adelante (`sudo -u x`, `env A=1`, `timeout 5`, `nice -n 5`). null: no corre nada.
 * `crudas` (las de `palabraDelShell`, una por palabra): una asignación con un valor que no se sabe (`env PATH="$PATH" cmd`)
 * sigue siendo una asignación, no el programa.
 */
function sinEnvoltorios(palabras, crudas) {
  let w = palabras;
  // cuántas palabras de adelante ya se sacaron: la cruda de `w[i]` es `crudas[base + i]` (null si se rearmaron)
  let base = 0;
  const asignacion = (i) => (w[i] !== null ? /^[A-Za-z_]\w*=/.test(w[i])
    : !!(crudas && crudas[base + i] && /^[A-Za-z_]\w*=/.test(crudas[base + i].raw)));
  for (let vueltas = 0; vueltas < 16 && w.length; vueltas++) {
    const prog = nombreDePrograma(w[0]);
    if (!ENVOLTORIOS.has(prog) || w[0] === null) return w;
    const conValor = ENVOLTORIOS.get(prog);
    // sin programa, abren un shell que lee la entrada: `sudo -s`, `sudo -Es`, `sudo --login`, `doas -s`, `pkexec`,
    // `runuser -`, `unshare -r`, `chroot /`
    if (prog === 'sudo' && w.slice(1).some((x) => x !== null && (/^-[A-Za-z]*[is][A-Za-z]*$/.test(x) || x === '--shell' || x === '--login'))
      && !primerArgumento(w, 1, conValor)) return ['sh'];
    if (['doas', 'pkexec', 'runuser', 'unshare'].includes(prog) && !primerArgumento(w, 1, conValor)) return ['sh'];
    if (prog === 'runuser' && w.slice(1).every((x) => x === '-' || x === '-l' || x === '--login')) return ['sh'];
    if (prog === 'chroot') {
      const raiz = primerArgumento(w, 1, conValor);
      if (raiz && !primerArgumento(w, raiz.n + 1, conValor)) return ['sh'];
    }
    // `flock -c 'texto' candado` (o `-nc`, `--command=texto`): las opciones van antes o después del candado, y el texto de
    // `-c` va a un shell igual
    if (prog === 'flock') {
      let texto;
      for (let n = 1; n < w.length && w[n] !== '--' && texto === undefined; n++) {
        const x = w[n];
        if (x === null || !/^-/.test(x)) continue;
        if (/^--command=/.test(x)) texto = x.slice('--command='.length);
        else if (x === '--command' || /^-[A-Za-z]*c$/.test(x)) texto = n + 1 < w.length ? w[n + 1] : null;
        else if (conValor.has(x)) n++;
      }
      if (texto !== undefined) { w = ['sh', '-c', texto]; crudas = null; continue; }
    }
    let i = 1;
    while (i < w.length && w[i] !== null && /^-/.test(w[i]) && w[i] !== '--') {
      if (prog === 'command' && /^-[a-zA-Z]*[vV]/.test(w[i])) return null;      // `command -v x` sólo dice dónde está
      // `env -S 'cmd a'`, `-S'cmd a'` pegado, `-iS 'cmd a'`, `--split-string='cmd a'`: el texto se parte en palabras y
      // es el programa con sus argumentos. Si el texto no se sabe, el programa tampoco (una duda, nunca «nada»)
      // (en `-uSSH_AUTH_SOCK` la `u` se lleva el resto como su valor: delante de la `S` van sólo opciones sin valor)
      const partir = prog === 'env' ? /^(?:--split-string(?:=([\s\S]*))?|-[A-BD-Za-tv-z0-9]*S([\s\S]*))$/.exec(w[i]) : null;
      if (partir) {
        const pegado = partir[1] !== undefined ? partir[1] : partir[2];
        const texto = pegado !== undefined && pegado !== '' ? pegado : w[i + 1];
        const siguen = pegado !== undefined && pegado !== '' ? w.slice(i + 1) : w.slice(i + 2);
        if (texto === null || texto === undefined) return [null, ...siguen];
        w = [...tokens(texto), ...siguen];
        crudas = null;
        i = -1;
        break;
      }
      i += conValor.has(w[i]) || conValorAlFinal(w[i], conValor) ? 2 : 1;
    }
    if (i < 0) continue;
    if (w[i] === '--') i++;
    // `env A=1 cmd` y `sudo A=1 cmd`: las asignaciones van antes del programa
    if (prog === 'env' || prog === 'sudo' || prog === 'doas') while (i < w.length && asignacion(i)) i++;
    if ((prog === 'timeout' || prog === 'gtimeout' || prog === 'chroot') && i < w.length) i++;         // la duración, la carpeta nueva
    if (prog === 'flock' && i < w.length) {                                     // el candado, y `-c texto` va a un shell
      i++;
      if (w[i] === '-c' || w[i] === '--command') { w = ['sh', '-c', ...w.slice(i + 1)]; crudas = null; continue; }
    }
    w = w.slice(i);
    base += i;
  }
  return w;
}

/** El primer argumento que no es una opción, desde `i` (salteando el valor de las que lo llevan aparte). */
function primerArgumento(w, i, conValor) {
  for (let n = i; n < w.length; n++) {
    const a = w[n];
    if (a === null) return { arg: null, n };
    if (a === '--') return n + 1 < w.length ? { arg: w[n + 1], n: n + 1 } : null;
    // `-o x` y `--rcfile x` son de los shells; con la lista de un intérprete, sólo cuenta esa lista (`python -O x.py`)
    if ((conValor ? conValor.has(a) : /^[-+][oO]$/.test(a) || /^--(?:rcfile|init-file)$/.test(a))) { n++; continue; }
    if (/^[-+]./.test(a)) continue;
    return { arg: a, n };
  }
  return null;
}

// ── 7b. las formas sin leer ────────────────────────────────────────────────────────────────────────────────────────
//
// Bash tiene cientos de formas de armar una ruta o un nombre, y seguir cada una con código propio no termina nunca: cada
// arreglo de una forma deja ver la siguiente. Esta lista cerrada nombra las formas que el lector NO lee enteras.
// `leerComando` dice cuáles usa el comando (`formasSinLeer`: `{ forma, tramo }` por aparición, con el tramo del
// comando recortado), y un freno que ve una en un comando que además nombra algo protegido contesta «no sé» y frena.
// Lo que una forma frena de más se arregla sólo si aparece en un comando real.
//
//   eval                         `eval` con un texto que no está escrito entero (una variable, lo que lee de un archivo)
//   shell-c                      `bash -c`, `sh -c`, `zsh -c` con un texto que no está escrito entero
//   source                       `source` o `.` de un archivo que no está nombrado entero
//   coproc                       un coproceso: su salida se lee después por un descriptor
//   funcion                      la definición de una función, y su llamada
//   printf-que-arma              `printf -v`; `printf %b` y `echo -e` en una sustitución o hacia una tubería
//   archivo-intermedio           un archivo que el comando escribe y después lee con `<` o con `cat … |`
//   indirecta                    `${!x}`, `declare -n`, y un descriptor que sale de una variable (`<&${C[0]}`)
//   parallel                     `parallel` con una plantilla o con sus datos en `<(…)`
//   grupo-en-tuberia             un grupo `{ …; }` o un subshell `( … )` cuya salida entra a una tubería
//   repeat                       `repeat` de zsh
//   asignacion-tras-redireccion  una asignación detrás de una redirección (`>s E=/etc`)
//   comodin-con-barra            un corchete de comodín con una barra invertida adentro (`[e\]]`)
//
// Un texto escrito entero (`eval 'rm x'`, `bash -c 'ls'`, `source ./a.sh`) no es una forma sin leer: se lee como
// comandos, y una forma de adentro cuenta. Lo que va entre comillas y no corre no cuenta.
const FORMAS_SIN_LEER = Object.freeze(['eval', 'shell-c', 'source', 'coproc', 'funcion', 'printf-que-arma', 'archivo-intermedio', 'indirecta',
  'parallel', 'grupo-en-tuberia', 'repeat', 'asignacion-tras-redireccion', 'comodin-con-barra']);
const TRAMO_DE_FORMA_MAX = 120;
const FORMAS_MAX = 64;                                    // un comando enorme no arma una lista sin fin: con una alcanza

function anotarForma(est, forma, tramo) {
  if (!est.formas || est.formas.length >= FORMAS_MAX) return;
  const t = String(tramo === undefined || tramo === null ? '' : tramo).replace(/\s+/g, ' ').trim().slice(0, TRAMO_DE_FORMA_MAX) || forma;
  if (!est.formas.some((x) => x.forma === forma && x.tramo === t)) est.formas.push({ forma, tramo: t });
}

/**
 * ¿La palabra tiene un corchete de comodín con una barra invertida o una comilla adentro? (`a[e\]]`, `a[t"]"]`). Bash,
 * zsh y cada lector del arnés cierran ese corchete en un lugar distinto. En una pasada: con miles de `[` sin cerrar no
 * crece con el cuadrado del largo.
 */
function corcheteConBarra(raw) {
  const t = String(raw);
  if (!t.includes('[') || !/[\\'"]/.test(t)) return false;
  let q = null;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) { if (c === '\\' && q === '"') i++; else if (c === q) q = null; continue; }
    if (c === '\\') { i++; continue; }
    if (c === "'" || c === '"') { q = c; continue; }
    if (c !== '[' || t[i - 1] === '$') continue;
    let k = i + 1;
    if (t[k] === '!' || t[k] === '^') k++;
    if (t[k] === ']') k++;
    let raro = false; let cerro = false;
    for (; k < t.length; k++) {
      const d = t[k];
      if (d === ']') { cerro = true; break; }
      if (d === ' ' || d === '\t' || d === '\n') break;
      // una clase adentro (`[[:alpha:]\]]`): su `]` no cierra el corchete
      // (el nombre de una clase es corto: se mira sólo ese tramo, no hasta el final de la palabra)
      if (d === '[' && t[k + 1] === ':') { const m = /^\[:[A-Za-z]{1,12}:\]/.exec(t.slice(k, k + 17)); if (m) { k += m[0].length - 1; continue; } }
      if (d === '\\') { raro = true; k++; continue; }
      if (d === "'" || d === '"') { raro = true; const f = t.indexOf(d, k + 1); if (f < 0) return false; k = f; }
    }
    if (cerro && raro) return true;
    if (k >= t.length) return false;                      // sin cierre hasta el final: ninguno de más adelante cierra
    i = k;                                                // lo ya recorrido no se vuelve a mirar
  }
  return false;
}

/** ¿El texto trae una expansión indirecta que el shell expande (`${!x}`, o `${(P)x}` de zsh)? Entre comillas simples no. */
function conIndirecta(raw) {
  const t = String(raw);
  if (!t.includes('${!') && !t.includes('${(')) return false;
  let q = null;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q === "'") { if (c === "'") q = null; continue; }
    if (c === '\\') { i++; continue; }
    if (c === "'" && q !== '"') { q = "'"; continue; }
    if (c === '"') { q = q === '"' ? null : '"'; continue; }
    if (c !== '$' || t[i + 1] !== '{') continue;
    if (t[i + 2] === '!') {
      // `${!A[@]}`, `${!A[*]}` (los índices de un arreglo) y `${!pre*}`, `${!pre@}` (los nombres que empiezan así) no son
      // una indirecta: el bucle de siempre sobre un arreglo las usa
      const f = t.indexOf('}', i + 3);
      if (f < 0 || !/^[A-Za-z_]\w*(?:\[[@*]\]|[*@])$/.test(t.slice(i + 3, f))) return true;
      continue;
    }
    if (t[i + 2] === '(') { const f = t.indexOf(')', i + 3); if (f > 0 && f - i < 24 && t.slice(i + 3, f).includes('P')) return true; }
  }
  return false;
}

// los que corren otro programa con sus palabras: la forma se mira en el programa de adentro
const DELANTE_DEL_PROGRAMA = new Set(['command', 'builtin', 'exec', 'sudo', 'env', 'nohup', 'noglob', 'nocorrect', 'time', '-']);
// los que arman una referencia a otra variable con `-n` (`export -n` sólo saca la marca de exportada: no es de éstos)
const DECLARAN = new Set(['declare', 'local', 'typeset']);
// los que vuelven palabras o comandos lo que leen por la entrada. `done`, `fi`, `esac` y `}`: el bucle, el `if` o el
// grupo que lee con un `read` adentro; `exec`: el descriptor que abre lo lee después un `read -u`
const CONVIERTEN_LA_ENTRADA = new Set(['xargs', 'parallel', 'read', 'mapfile', 'readarray', 'done', 'fi', 'esac', '}', 'exec', 'bash', 'sh', 'zsh', 'dash', 'ksh', 'source', '.', 'eval']);
// los que leen de un descriptor dado por opción (`read -u $fd`)
const LEEN_DE_UN_DESCRIPTOR = new Set(['read', 'mapfile', 'readarray']);
// las palabras de control y los envoltorios que pueden ir delante del programa que recibe una tubería
const DELANTE_DEL_QUE_RECIBE = new Set(['while', 'until', 'if', 'time', '!', ...DELANTE_DEL_PROGRAMA]);

/**
 * Dónde está el programa entre las palabras de un comando: saltea los envoltorios (`env`, `command`, `sudo`…), con sus
 * opciones y las asignaciones que llevan delante (`env A=1 xargs`, `command -p printf`). `delante`: qué cuenta como
 * envoltorio. El programa se compara por su nombre, sin la carpeta: `/usr/bin/xargs` es `xargs`.
 */
function dondeEstaElPrograma(palabras, delante) {
  let n = 0;
  let envoltorio = null;                                  // el último envoltorio salteado: sus opciones con valor
  while (n < palabras.length - 1 && palabras[n] !== null) {
    const w = nombreDePrograma(palabras[n]);
    // (también los envoltorios con su opción y su valor: `sudo -u root`, `timeout 5`, `nice -n 5`, `env -u X`)
    if (delante.has(w) || ENVOLTORIOS.has(w)) {
      envoltorio = ENVOLTORIOS.has(w) ? w : null;
      n++;
      if (w === 'timeout' || w === 'gtimeout') {
        while (n < palabras.length - 1 && palabras[n] !== null && palabras[n].startsWith('-')) n += ENVOLTORIOS.get(w).has(palabras[n]) ? 2 : 1;
        // la duración (`5`, `.5`, o una que no se sabe: `"$T"`)
        if (n < palabras.length - 1 && (palabras[n] === null || /^\.?\d/.test(palabras[n]))) n++;
      }
      continue;
    }
    if (ASIGNACION.test(palabras[n])) { n++; continue; }
    if (n > 0 && w.startsWith('-')) { n += envoltorio && ENVOLTORIOS.get(envoltorio).has(w) ? 2 : 1; continue; }
    break;
  }
  return Math.min(n, Math.max(palabras.length - 1, 0));
}

/**
 * El programa de la etapa que recibe una tubería, por su texto: sin sus redirecciones (`| 2>/dev/null xargs`) ni sus
 * envoltorios (`| timeout 5 bash`). La que es un bucle o un grupo llega como su marca, y cuenta como `done`: adentro
 * puede haber un `read`.
 */
function quienRecibe(recibe) {
  if (/^\s*__COMPUESTO__\d+__/.test(String(recibe || ''))) return 'done';
  // (partido como el shell: un valor entre comillas con un espacio, `A="b c"`, es una sola palabra; una palabra con
  // una variable no se sabe y queda null)
  let items;
  // (null = «no sé quién recibe»: no anota la lectura acá. lexWords no tira con ningún texto; si alguna vez tirara, la
  // etapa que recibe se lee en su propio turno, y un comando que no se puede leer ahí queda como duda, que frena)
  try { items = lexWords(String(recibe || '').trim()); } catch { return null; }
  const ws = [];
  for (let j = 0; j < items.length; j++) {
    if (items[j].type === 'redir') { if (items[j + 1] && items[j + 1].type === 'word') j++; continue; }
    const raw = String(items[j].raw);
    ws.push(/[$`]/.test(raw) && !ASIGNACION.test(raw) ? null : raw.replace(/['"\\]/g, ''));
  }
  if (!ws.length) return null;
  const k = dondeEstaElPrograma(ws, DELANTE_DEL_QUE_RECIBE);
  return ws[k] === null ? null : nombreDePrograma(ws[k]);
}

/**
 * Las formas sin leer de un comando simple. `palabras`: las del shell (null la que no se sabe); `parsed`: el comando
 * partido; `haciaTuberia`: su salida entra a una tubería; `via`: por dónde llega a correr; `recibe`: el texto de la
 * etapa que recibe su salida, si entra a una tubería.
 */
function formasDelComando(seg, parsed, palabras, { via, est, haciaTuberia, recibe, previo }) {
  if (!est.formas) return;
  const tramo = seg.texto;
  const n = dondeEstaElPrograma(palabras, DELANTE_DEL_PROGRAMA);
  const prog = palabras.length && palabras[n] !== null ? nombreDePrograma(palabras[n]) : null;
  const resto = palabras.slice(n + 1);
  const sabidas = resto.filter((x) => x !== null);
  if (prog === 'coproc') anotarForma(est, 'coproc', tramo);
  if (prog === 'repeat') anotarForma(est, 'repeat', tramo);
  const armaPalabra = via === 'sustitucion' || haciaTuberia;
  if (prog === 'printf') {
    // `-v` es la opción sólo delante del formato; detrás, o tras `--`, es un dato
    let k = 0; let conV = false;
    while (k < resto.length && resto[k] !== null && resto[k].startsWith('-') && resto[k] !== '--' && resto[k].length > 1) {
      if (resto[k].startsWith('-v')) { conV = true; if (resto[k] === '-v') k++; }
      k++;
    }
    if (resto[k] === '--') k++;
    // el formato arma la palabra con `%b` (no con `%%b`, que imprime un signo y una letra) o con sus propios escapes
    // (`\x2e`, `\056`, `.`), que printf lee aunque no haya `%b`
    const formato = resto[k] === null ? String(parsed.words[n + 1 + k] || '') : String(resto[k] === undefined ? '' : resto[k]);
    const sinDobles = formato.split('%%').join('');
    if (conV) anotarForma(est, 'printf-que-arma', tramo);
    else if (armaPalabra && (/%[-+ #0-9.*]{0,16}b/.test(sinDobles) || /\\(?:x[0-9a-fA-F]|[0-7]|[uU][0-9a-fA-F])/.test(formato))) anotarForma(est, 'printf-que-arma', tramo);
  }
  if (prog === 'echo' && armaPalabra) {
    // sus opciones van adelante: `-e`, `-ne`, `-en`…; la primera palabra que no es una opción las termina
    for (const x of resto) {
      if (x === null || !/^-[neE]+$/.test(x)) break;
      if (x.includes('e')) { anotarForma(est, 'printf-que-arma', tramo); break; }
    }
  }
  if (prog === 'parallel') {
    const plantilla = sabidas.some((x) => /^--(?:tmpl|tem(?:p(?:l(?:a(?:t(?:e)?)?)?)?)?)(?:=|$)/.test(x));
    // sus datos en `<(…)`, suelto o pegado a la opción (`-a<(…)`, `--arg-file=<(…)`)
    if (plantilla || parsed.words.some((x) => /^(?:-a|--arg-file=)?<\(/.test(String(x)))) anotarForma(est, 'parallel', tramo);
  }
  // un descriptor que sale de una variable, dado por opción: `read -u $fd`, `read -u"$fd"`
  if (prog !== null && LEEN_DE_UN_DESCRIPTOR.has(prog)) {
    const ws = parsed.words.slice(n + 1).map(String);
    // (también con las opciones juntas: `read -ru $fd`, `mapfile -tu"$fd"`)
    const conU = (w) => /^-[A-Za-z]*u/.exec(w);
    if (ws.some((w, k) => { const m = conU(w); return !!m && (m[0].length === w.length ? /[$`]/.test(ws[k + 1] || '') : /[$`]/.test(w.slice(m[0].length))); })) anotarForma(est, 'indirecta', tramo);
  }
  if (prog !== null && DECLARAN.has(prog) && sabidas.some((x) => /^-[A-Za-z]*$/.test(x) && x.includes('n'))) anotarForma(est, 'indirecta', tramo);
  const escritas = [...parsed.words, ...parsed.assignments.map((a) => a.raw), ...parsed.redirections.map((r) => r.target || '')];
  if (escritas.some(conIndirecta)) anotarForma(est, 'indirecta', tramo);
  // un descriptor que sale de una variable: `<&${C[0]}`, `>&$fd`
  if (parsed.redirections.some((r) => /^[<>]&$/.test(String(r.op)) && /[$`]/.test(String(r.target || '')))) anotarForma(est, 'indirecta', tramo);
  // (adentro de `[[ x =~ … ]]` un corchete es parte de una expresión regular, no un comodín de nombres de archivo)
  if (parsed.words[0] !== '[[' && escritas.some(corcheteConBarra)) anotarForma(est, 'comodin-con-barra', tramo);
  // una asignación detrás de una redirección, antes del programa: `>s E=/etc`, `2>&1 E=/etc`
  {
    let trasRedireccion = false;
    const items = lexWords(seg.texto);
    for (let k = 0; k < items.length; k++) {
      const it = items[k];
      if (it.type === 'redir') { trasRedireccion = true; if (items[k + 1] && items[k + 1].type === 'word') k++; continue; }
      if (MARCA_DE_HEREDOC.test(it.raw)) { trasRedireccion = true; continue; }       // un heredoc también es una redirección
      if (ASIGNACION.test(it.raw)) { if (trasRedireccion) { anotarForma(est, 'asignacion-tras-redireccion', tramo); break; } continue; }
      if (RESERVADAS.has(it.raw)) continue;
      break;
    }
  }
  // lo que el comando lee de un archivo y vuelve palabras o comandos: por `<`, por la opción de archivo de `xargs` y
  // `parallel`, o por un `cat archivo |` (que es lo mismo), hacia quien arma argumentos con lo que lee (`xargs`, `read`,
  // un bucle, un shell). Quien sólo lo muestra o lo filtra (`grep x < f`, `cat f | head`) no cuenta: medido en los
  // comandos reales de una máquina, eran casi todos. Con otro filtro en el medio (`cat f | tr a a | xargs`) no se sigue.
  const consume = (nombre) => nombre !== null && CONVIERTEN_LA_ENTRADA.has(nombre);
  const lee = (raw, donde) => est.lecturasDeArchivo.push({ lugar: anotarRuta(raw, est), tramo: donde });
  const porLaEntrada = parsed.redirections.filter((r) => r.op === '<' && r.target && r.target !== '/dev/null').map((r) => r.target);
  // (sin programa: lo que sigue al cierre de un grupo o de un subshell, `{ read f; …; } < f`, y `$(< f)`, que es `$(cat f)`)
  const sinPrograma = !parsed.words.length && (previo === ')' || via === 'sustitucion');
  if (consume(prog) || consume(parsed.words.length ? nombreDePrograma(parsed.words[0]) : null) || sinPrograma) {
    for (const t of porLaEntrada) lee(t, tramo);
  }
  if (prog === 'xargs' || prog === 'parallel') {
    let deArchivos = false;                                // detrás de `::::` van archivos con los datos, hasta otro `:::`
    for (let k = n + 1; k < parsed.words.length; k++) {
      const w = String(parsed.words[k]);
      if (/^:{3,4}\+?$/.test(w)) { deArchivos = w.startsWith('::::'); continue; }
      if (deArchivos) { lee(parsed.words[k], tramo); continue; }
      if ((w === '-a' || w === '--arg-file') && parsed.words[k + 1] !== undefined && !String(parsed.words[k + 1]).startsWith('<(')) lee(parsed.words[k + 1], tramo);
      else if (w.startsWith('--arg-file=') && !w.includes('<(')) lee(w.slice('--arg-file='.length), tramo);
      else if (/^-[^-]/.test(w)) {
        // las opciones cortas juntas (`-ra f`, `-0a f`) o pegadas a su valor (`-a/tmp/l`): la `a` lleva el archivo, y
        // otra opción con valor antes que ella (`-n1`, `-I{}`) se come el resto de la palabra
        for (let j = 1; j < w.length; j++) {
          if (w[j] === 'a') {
            const valor = j + 1 < w.length ? w.slice(j + 1) : parsed.words[k + 1];
            if (valor !== undefined && valor !== null && !String(valor).startsWith('<(')) lee(valor, tramo);
            break;
          }
          if ('dEeIiLlnPsS'.includes(w[j])) break;
        }
      }
    }
  }
  // `$(cat f)`: lo que imprime el `cat` de una sustitución se vuelve palabras del comando de afuera. Un filtro
  // (`$(grep -c x f)`, `$(tail -1 f)`) no cuenta: casi siempre cuenta o resume, y medido sumaba 48 frenos de más en 28
  // días (límite escrito, T-1680)
  if (prog === 'cat' && via === 'sustitucion' && !haciaTuberia) {
    for (const raw of parsed.words.slice(n + 1)) if (!String(raw).startsWith('-') && !MARCA_DE_HEREDOC.test(raw)) lee(raw, tramo);
    for (const t of porLaEntrada) lee(t, tramo);
  }
  if (prog === 'cat' && haciaTuberia) {
    // (lo que recibe la tubería y es un bucle o un grupo llega como su marca: adentro puede haber un `read`)
    const quien = quienRecibe(recibe);
    if (consume(quien)) {
      const donde = `${tramo} | ${String(recibe).trim()}`;
      for (const raw of parsed.words.slice(n + 1)) if (!String(raw).startsWith('-') && !MARCA_DE_HEREDOC.test(raw)) lee(raw, donde);
      for (const t of porLaEntrada) lee(t, donde);
    }
  }
  if (prog !== null) est.programasLeidos.push({ programa: prog, tramo });
}

/**
 * Lo que entra por un heredoc, como lo arma el shell. Con comillas en la palabra (`<<'EOF'`) el cuerpo es texto tal
 * cual. Sin comillas el shell expande `$X`, `${X}`, `$(…)`, `$1` y las comillas invertidas: una variable que el comando
 * define o del entorno conocido se reemplaza; cualquier otra cosa deja el texto sin saber (`texto: null`, con el cuerpo
 * como `parcial`), igual que `bash -c "… $D …"` o `echo "… $D …" > s.sh`.
 */
function cuerpoDelHeredoc(h, est) {
  const c = h.cuerpo;
  if (h.comillas || !/[$`]/.test(c)) return { texto: c, heredoc: true };
  const valor = (nombre) => {
    const vars = est.ctx.vars || {};
    if (Object.prototype.hasOwnProperty.call(est.ctx.arrays || {}, nombre)) return null;
    if (Object.prototype.hasOwnProperty.call(vars, nombre)) {
      const v = Array.isArray(vars[nombre]) ? (vars[nombre].length === 1 ? vars[nombre][0] : null) : vars[nombre];
      if (typeof v !== 'string' || v === SIN_RESOLVER || v.includes(DESCONOCIDO)) return null;
      return v.replace(/\\(.)/g, '$1');
    }
    const env = est.ctx.env || {};
    return Object.prototype.hasOwnProperty.call(env, nombre) && typeof env[nombre] === 'string' ? env[nombre] : null;
  };
  let sabe = true;
  const texto = c.replace(/\\([$`\\])|`|\$(?:\{([A-Za-z_][A-Za-z0-9_]*)\}|([A-Za-z_][A-Za-z0-9_]*)|([^\s"']))?/g, (m, esc, n1, n2, otro) => {
    if (esc) return esc;
    if (m === '`' || otro !== undefined) { sabe = false; return m; }
    if (m === '$') return m;
    const v = valor(n1 || n2);
    if (v === null) { sabe = false; return m; }
    return v;
  });
  return sabe ? { texto, heredoc: true } : { texto: null, parcial: c, heredoc: true };
}

/** Las formas que se ven cruzando el comando entero: la llamada a una función suya, y el archivo que escribe y lee. */
function formasDelCruce(est) {
  for (const p of est.programasLeidos) if (est.funciones.has(p.programa)) anotarForma(est, 'funcion', p.tramo);
  // (sin ruta resuelta se comparan los nombres como están escritos, sin sus comillas: `> "$T"` y `< $T` son el mismo)
  // Si a un lado le falta la ruta (detrás de un `cd x;`, que puede fallar, la carpeta no se sabe) se compara el último
  // tramo del nombre: `> l` y `< /tmp/l` son el mismo archivo si el `cd` llegó (del lado seguro)
  // (en Windows el disco no distingue mayúsculas: `\\SRV\L` y `\\srv\l` son el mismo, también sin ruta)
  const limpio = est.plataforma === 'win32' ? (x) => String(x).replace(/['"]/g, '').toLowerCase() : (x) => String(x).replace(/['"]/g, '');
  const ultimo = (x) => limpio(x).replace(/\/+$/, '').split('/').pop();
  const igual = (a, b) => {
    if (a.ruta && b.ruta) return a.ruta.toLowerCase() === b.ruta.toLowerCase();
    const x = a.ruta || a.nombre;
    const y = b.ruta || b.nombre;
    if (!x || !y) return false;
    return limpio(x) === limpio(y) || (!!ultimo(x) && ultimo(x) === ultimo(y));
  };
  const mismoLugar = est.plataforma === 'win32' ? conLaUnidadTambien(igual) : igual;
  for (const l of est.lecturasDeArchivo) {
    if (est.escrituras.some((e) => mismoLugar(e, l.lugar))) anotarForma(est, 'archivo-intermedio', l.tramo);
  }
}

/**
 * Lee el comando entero. Ver el comentario de arriba de la sección para lo que devuelve.
 *
 * La segunda lectura: si el comando tiene una asignación que puede no correr (`cd x && R=/a;`,
 * `( R=/a );`, `R=/a &`), se lee otra vez entero con lo que la variable valía antes (el ambiente o «no sé») y el
 * resultado va en `priorReading`; sin esa asignación, `priorReading` es null. La lectura que devuelve es la de siempre,
 * con los mismos campos y valores: sólo `formasSinLeer` suma al final las formas de la segunda que no estaban, y el guion
 * que corre un shell cuyo lugar sabía la de siempre y la segunda no (`$J/x.sh`, `bash $J/x.sh`). Si la segunda lectura
 * falla, `formasSinLeer` es null: los frenos que la miran lo leen como «no sé». Quien compare lecturas (el registro de
 * diferencias entre lectores) tiene que mirar las DOS: la de siempre no dice que la variable pudo quedar con lo de antes.
 * `secondReader`: sólo para las pruebas, reemplaza la segunda lectura.
 * @param {string} cmd
 * `plataforma`: la de las rutas (por omisión, la de la máquina); con `win32` las que tienen unidad salen `C:/a/b`.
 * @param {{ cwd?: string|null, home?: string, env?: object, plataforma?: string, seguirLoEscrito?: boolean, secondReader?: Function }} [opciones]
 */
function leerComando(cmd, opciones) {
  const today = readOnce(cmd, opciones, false);
  const { mayNotRun } = today;
  delete today.mayNotRun;
  today.priorReading = null;
  if (!mayNotRun) return today;
  let prior;
  try {
    prior = opciones && typeof opciones.secondReader === 'function' ? opciones.secondReader(cmd, opciones) : readOnce(cmd, opciones, true);
    delete prior.mayNotRun;
  } catch {
    today.formasSinLeer = null;
    return today;
  }
  today.priorReading = prior;
  const formas = { formas: today.formasSinLeer };
  for (const f of prior.formasSinLeer) anotarForma(formas, f.forma, f.tramo);
  // un guion que corre un shell (directo o con bash), que la de siempre sabía cuál es y la segunda no. Si la de siempre
  // tampoco lo sabía (una variable que nunca se asignó), el hueco no es de la asignación que puede no correr: no se anota
  // acá. Lo que corre un intérprete (`node $J/x.js`) no se anota: es el mismo hueco con cualquier variable que no se
  // conoce, y anotarlo sólo acá frenaba comandos de todos los días (T-1802)
  const unknownToday = new Set(today.corridos.filter((c) => !c.ruta).map((c) => String(c.nombre)));
  for (const c of prior.corridos) {
    if (c.porShell && !c.ruta && !unknownToday.has(String(c.nombre))) anotarForma(formas, 'shell-c', `${c.como} ${c.nombre || '<no se sabe>'}`);
  }
  return today;
}

function readOnce(cmd, opciones, keepPrior) {
  opciones = opciones || {};
  const home = opciones.home || os.homedir();
  const cwd = opciones.cwd === undefined ? process.cwd() : opciones.cwd;
  const env = { ...(opciones.env || {}) };
  if (cwd && env.PWD === undefined) env.PWD = cwd;
  if (env.HOME === undefined) env.HOME = home;
  const est = {
    home, carpeta: cwd, carpetaSiSale: cwd, plataforma: opciones.plataforma || process.platform, paso: 0, ctx: { vars: {}, arrays: {}, env, home, budget: new ExpansionBudget(), keepPrior },
    comandos: [], textos: [], escrituras: [], corridos: [], copias: [], dudas: [], etapasPorTuberia: [],
    yaCorrio: new Set(),                                  // textos que algo corrió como comandos: no son texto
    // un CDPATH puesto en cualquier lado del texto: un `cd x` relativo puede ir a otra carpeta (del lado seguro)
    conCdpath: /(?:^|[\s;&|(`'"])CDPATH\+?=/.test(String(cmd || '')),
    interpreteDe: new WeakMap(),                          // lo que corre un intérprete (un corrido): cuál
    // las formas sin leer (7b): las que usa el comando, las funciones que define, lo que lee de un archivo y sus programas
    formas: [], funciones: new Set(), lecturasDeArchivo: [], programasLeidos: [],
  };
  leerTexto(String(cmd || ''), 'directo', 0, est);
  const escritoYCorrido = cruzarLoEscrito(est);
  const dudasDeArriba = new Set(est.dudas);
  const comandosDeArriba = est.comandos.length;
  // lo escrito que corre un shell se lee también como comandos: es lo que va a correr (salvo `seguirLoEscrito: false`)
  for (const x of opciones.seguirLoEscrito === false ? [] : escritoYCorrido) {
    if (x.corrido.porShell && typeof x.escritura.texto === 'string') leerTexto(x.escritura.texto, 'escrito', 1, est);
    // lo que corre un intérprete es código: si llama a un shell, la duda (T-1010: un guion de node escrito y corrido que
    // commitea con execSync)
    else if (typeof x.escritura.texto === 'string') dudaDeCodigo(est.interpreteDe.get(x.corrido) || 'un intérprete', x.escritura.texto, est);
    // escrito con un texto que no se sabe entero (`echo "… $MSG" > c.sh && bash c.sh`, una descarga): no se puede leer
    else {
      est.dudas.push('un guion escrito con un texto que no se sabe entero, y corrido');
      // (`echo "$X" > s; bash s`, `chmod +x s; ./s`: el archivo que escribe y después corre un shell). Lo que corre un
      // intérprete (`node probe.js`) es código, y un corrido que puede no ser el escrito (`for f …; bash $f`) es una
      // duda: medido en los comandos reales, eran casi todos y frenaban de más
      if (x.corrido.porShell && !x.dudoso) anotarForma(est, 'archivo-intermedio', x.nombre || x.ruta);
    }
  }
  formasDelCruce(est);
  const { comandos, escrituras, corridos, copias } = est;
  // la marca interna de «no sé» (de leer un texto que no se sabe entero) no sale como texto ni como nombre
  const conMarca = (x) => typeof x === 'string' && x.includes(DESCONOCIDO);
  for (const e of escrituras) if (conMarca(e.texto)) e.texto = null;
  for (const x of [...escrituras, ...corridos, ...copias.flatMap((c) => [...c.desde, c.hasta])]) {
    if (conMarca(x.nombre)) x.nombre = x.nombre.split(DESCONOCIDO).join('<no se sabe>');
  }
  const textos = [...new Set(est.textos)].filter((t) => !est.yaCorrio.has(t) && !conMarca(t));
  return { comandos, textos, escrituras, corridos, copias, escritoYCorrido, dudas: [...new Set(est.dudas)], etapasPorTuberia: est.etapasPorTuberia,
    dudasDeLoEscrito: [...new Set(est.dudas)].filter((d) => !dudasDeArriba.has(d)), comandosDeArriba, formasSinLeer: est.formas, mayNotRun: !!est.ctx.mayNotRun };
}

/**
 * Lee un texto de comandos (el de arriba, el de un `bash -c`, el cuerpo de un heredoc que lee un shell…). `heredados`:
 * los heredocs del texto de afuera, cuando éste es una sustitución suya (sus marcas ya están puestas).
 */
// lo que se lee adentro de un texto que corre otro shell (todo menos 'directo' y 'sustitucion'): lo anotado lleva `adentro`
function leerTexto(texto, via, hondo, est, heredados) {
  const antes = est.adentro;
  if (via !== 'directo' && via !== 'sustitucion') est.adentro = true;
  try { leerTextoEnSuShell(texto, via, hondo, est, heredados); } finally { est.adentro = antes; }
}

function leerTextoEnSuShell(texto, via, hondo, est, heredados) {
  if (hondo > LECTURA_MAX_HONDO) { est.dudas.push(`más de ${LECTURA_MAX_HONDO} niveles de comandos adentro de otros`); return; }
  if (heredados) { leerSegmentos(texto, via, hondo, est, heredados); return; }
  let hs = [];
  try { hs = heredocs(texto); } catch { hs = []; }
  // una comilla sin cerrar (el shell no corre el comando: da error) o un heredoc sin su renglón de cierre (el shell toma
  // el resto como cuerpo): el lector los lee como puede, y lo dice
  const avisos = {};
  try { heredocsLeidos(texto, avisos); } catch { /* sin avisos */ }
  if (avisos.comillaAbierta) est.dudas.push('una comilla sin cerrar: el comando no se pudo leer entero');
  if (avisos.sinCierre) est.dudas.push('un heredoc sin su renglón de cierre');
  // un `<<` entre comillas, en un comentario o en una cuenta (`$((1<<2))`) puede no ser un heredoc: si se lo toma por uno,
  // los renglones de abajo desaparecen. Se leen también sin él, y queda la duda
  const dudosos = heredocsDudosos(texto, hs);
  if (dudosos.length) {
    est.dudas.push('un << que puede no ser un heredoc: el comando se leyó de las dos formas');
    let sinEsos = texto;
    for (const i of [...dudosos].sort((x, y) => y - x)) sinEsos = `${sinEsos.slice(0, i)}  ${sinEsos.slice(i + 2)}`;
    leerTexto(sinEsos, via, hondo, est);
  }
  // cada heredoc con marca propia; los que siguen a otro en su misma línea no la llevan: su `<<` queda escrito en esa
  // línea y se toman en orden, por ese operador (`cat <<A; cat <<B | bash`)
  const cuerpos = [];
  cuerpos.seguidores = [];
  cuerpos.siguiente = 0;
  let sin = sinHeredocs(texto);
  {
    let desde = -1;
    for (const h of hs) {
      if (h.indice < desde) cuerpos.seguidores.push(h);
      else cuerpos.push(h);
      desde = h.fin;
    }
    let n = 0;
    sin = sin.replace(/__HEREDOC__/g, () => `__HEREDOC__${n++}__`);
    if (n !== cuerpos.length) { est.dudas.push('los heredocs del comando no se pudieron emparejar con su comando'); cuerpos.length = 0; }
  }
  leerSegmentos(sin, via, hondo, est, cuerpos);
}

/** Dónde están los `<<` de los heredocs que pueden no serlo: entre comillas, en un comentario o adentro de `$((…))`. */
function heredocsDudosos(texto, hs) {
  if (!hs.length) return [];
  const f = posicionesFueraDeComillas(texto);
  const cuentas = [];
  const sustituciones = [];                                          // adentro de `"$(…)"` un heredoc sí es heredoc
  for (let i = texto.indexOf('$('); i >= 0; i = texto.indexOf('$(', i + 1)) {
    const k = cierreDe(texto, i + 1);
    if (k > 0) (texto[i + 2] === '(' ? cuentas : sustituciones).push([i, k]);
  }
  const adentro = (lista, i) => lista.some(([a, b]) => i > a && i < b);
  return hs.map((h) => h.indice).filter((i) => (!f(i) && !adentro(sustituciones, i)) || adentro(cuentas, i));
}

/**
 * ¿Los paréntesis del texto cierran bien, sin contar los que van entre comillas? Así decide bash si `((…))` es una cuenta:
 * en `((: "(" ; a | b ) ; ( : ")"))` el primer `)` de afuera cierra antes de tiempo, y son dos subshells.
 */
function balanceadoFueraDeComillas(t) {
  const f = posicionesFueraDeComillas(t);
  let hondo = 0;
  for (let i = 0; i < t.length; i++) {
    if (!f(i)) continue;
    if (t[i] === "(") hondo++;
    else if (t[i] === ")" && --hondo < 0) return false;
  }
  return hondo === 0;
}

/** Los comandos simples de un texto ya sin heredocs (con sus marcas), con la tubería de uno a otro. */
function leerSegmentos(sin0, via, hondo, est, cuerpos, tuberia) {
  // los comentarios en blanco (con su salto de renglón): un apóstrofo adentro (`# don't`) no abre nada, tampoco en el
  // patrón de un `case`
  const enCrudo = String(sin0);
  const fc = posicionesFueraDeComillas(enCrudo);
  // (cada recorrido de comillas se reusa mientras el texto no cambie: con 150 KB de `$(` sin cerrar, cada nivel relee
  // casi todo el comando)
  let sinComentarios = enCrudo;
  if (fc.conComentario) {
    const partes = [];
    for (let i = 0; i < enCrudo.length; i++) partes.push(fc.esComentario(i) ? ' ' : enCrudo[i]);
    sinComentarios = partes.join('');
  }
  // `case x in⏎  a|b) …`: el partidor abre el `case` sólo si `in` sigue en el mismo renglón
  const fi = sinComentarios === enCrudo ? fc : posicionesFueraDeComillas(sinComentarios);
  const conIn = sinComentarios.replace(/(\bcase[ \t]+(?:"[^"\n]*"|'[^'\n]*'|[^\s"';&|]+)[ \t]+in)[ \t]*\n/g,
    (m, cabeza, i) => (fi(i) ? `${cabeza} ` : m));
  // `(( i++ ))` es una cuenta, no un subshell con un programa `i++`: queda como `:` (sus `$(…)` se leen igual abajo)
  const fCuentas = conIn === sinComentarios ? fi : posicionesFueraDeComillas(conIn);
  const conCuentas = conIn.replace(/(^|[;&|\n]\s*|\b(?:then|do|else)\s+)\(\(((?:[^()]|\([^()]*\))*)\)\)/g,
    (m, antes, adentro, i) => (!fCuentas(i + antes.length) || !balanceadoFueraDeComillas(adentro) ? m
      : `${antes}: ${substitutions(adentro).map((x) => `"$(${x})"`).join(' ')}`));
  // un `case` detrás de `do`, `then` o `else` (`do case $s in a|b) …`): el partidor lo reconoce sólo al principio de un
  // comando, y si no, toma su patrón por una tubería. Se le pone un `;` delante, fuera de comillas (el partidor de los
  // frenos de hoy no se toca)
  const fuera = conCuentas === conIn ? fCuentas : posicionesFueraDeComillas(conCuentas);
  // sólo donde `do`/`then`/`else` son la palabra de control (en posición de comando), no un argumento (`echo do case`)
  const conCase = conCuentas.replace(/\b(do|then|else)([ \t]+)(?=case[ \t])/g, (m, palabra, blancos, i) => {
    const antes = conCuentas.slice(0, i).replace(/[ \t]+$/, '');
    return fuera(i) && (antes === '' || /[;&|\n(){}]$/.test(antes)) ? `${palabra};${blancos}` : m;
  });
  // lo que recibe una tubería y es un grupo, un subshell, un bucle, un `if` o un `case`: todo lo de adentro lee la misma
  // entrada. Se saca entero y se lee aparte, con la tubería heredada
  const compuestos = [];
  const fGrupo = posicionesFueraDeComillas(conCase);
  const conGrupo = conCase.replace(/(^|[;&|\n(]\s*|\b(?:then|do|else)\s+)\{\(/g, (m, antes, i) => (fGrupo(i + antes.length) ? `${antes}{ (` : m));
  const sin = compuestosTrasTuberia(conGrupo, compuestos);
  // las sustituciones del texto entero: las que no salen en ningún comando (la del patrón de un `case`) se leen al final
  const leidas = new Set();
  let segs;
  try { segs = lex(sin, { keepSubst: true, conGrupos: true }); } catch { est.dudas.push('el comando no se pudo partir'); return; }
  // los subshells y cuerpos de función abiertos, con la carpeta «si sale» de antes: al cerrarse, vuelve (un grupo `{ }` no)
  const grupos = [];
  const cerrarGrupos = (quedan) => {
    while (grupos.length && !quedan.some((g) => g.id === grupos[grupos.length - 1].id)) {
      const g = grupos.pop();
      if (g.k !== 'grupo') est.carpetaSiSale = g.antes;
    }
  };
  // un subshell o un grupo (el partidor no deja su marca si el comando empieza con uno): se mira en el texto, sin lo citado
  const f = posicionesFueraDeComillas(sin);
  let afuera = '';
  for (let i = 0; i < sin.length; i++) afuera += f(i) ? sin[i] : '_';
  const hayGrupo = segs.some((s) => s.sep === '(' || s.sep === ')')
    || /(?:^|[;&|\n]|\b(?:then|do|else))\s*[({](?![(])/.test(afuera);
  // una función con paréntesis (`f() { …; }`): el partidor se come el `()`, así que se mira en el texto. Su cuerpo corre
  // cuando alguien la llama, después de lo que sigue: el orden escrito no es el de correr
  if (/(?:^|[;&|\n{(]\s*)(?:function\s+)?[A-Za-z_][\w.:-]*\s*\(\s*\)\s*[{(]/.test(sin)) est.sinOrden = true;
  if (/(?:^|[^&>|<])&(?![&>])|\|/.test(afuera)) est.sinOrden = true;
  // las formas sin leer que se ven en el texto (7b): una función definida, y un grupo o un subshell hacia una tubería
  if (est.formas) {
    // la definición, con cualquier cuerpo: `f() { …; }`, `f() if …; fi`, `f() echo x` (zsh), `function f g { …; }`
    // (zsh) y la función sin nombre de zsh, `() { …; }`. Sólo en posición de comando: `echo f()` es una palabra
    // `then`, `do` y `else` cuentan como palabra suelta: adentro de otra palabra (`a-do-b`) no abren un comando, y
    // probarlos ahí volvía cuadrática la lectura de una palabra larga con guiones
    for (const m of afuera.matchAll(/(?:^|[;&|\n{(]|(?<![^\s;&|(){])(?:then|do|else)(?=[ \t]))[ \t]*(?:function[ \t]+([^\s(){};&|]+)|([A-Za-z_][\w.:-]*)[ \t]*\([ \t]*\)|\([ \t]*\)[ \t]*\{)/g)) {
      const nombre = m[1] || m[2];
      if (nombre) est.funciones.add(nombre);
      anotarForma(est, 'funcion', sin.slice(m.index, m.index + TRAMO_DE_FORMA_MAX));
    }
    for (let k = 0; k < segs.length; k++) {
      const suyos = (segs[k].grupos || []).filter((g) => g.k === 'sub' || g.k === 'grupo');
      if ((segs[k].grupos || []).some((g) => g.k === 'funcion')) anotarForma(est, 'funcion', segs[k].texto);
      // un grupo en el medio de una tubería (`a | { …; } | b`): llega como la marca del compuesto que recibe la de antes
      const medio = marcaDeCompuesto(segs[k].texto);
      if (medio && (segs[k].sep === '|' || segs[k].sep === '|&') && compuestos.escritos && /^\s*[{(]/.test(String(compuestos.escritos[medio.n] || ''))) {
        anotarForma(est, 'grupo-en-tuberia', `${compuestos.escritos[medio.n]} | ${segs[k + 1] ? segs[k + 1].texto : ''}`);
      }
      // un bucle, un `if` o un `case` cuya salida entra a quien la vuelve palabras o comandos (`for …; done | xargs`,
      // `fi | bash`). Hacia un filtro (`done | sort`) no: lo que imprime el bucle lo sigue el lector
      if ((segs[k].sep === '|' || segs[k].sep === '|&') && /^(?:done|fi|esac)$/.test(String(segs[k].texto).trim().split(/\s+/)[0])
        && soloRedirecciones(String(segs[k].texto).trim().replace(/^\S+/, '')) && segs[k + 1]
        && CONVIERTEN_LA_ENTRADA.has(quienRecibe(segs[k + 1].texto))) {
        anotarForma(est, 'grupo-en-tuberia', `${segs[k].texto} | ${segs[k + 1].texto}`);
      }
      if (!suyos.length) continue;
      // un grupo cuya salida va a una sustitución de proceso (`{ …; } > >(xargs rm)`) es la misma tubería
      if (segs[k].sep === ')' && segs[k + 1] && />\s*>\(/.test(segs[k + 1].texto) && suyos.some((g) => !(segs[k + 1].grupos || []).some((x) => x.id === g.id))) {
        anotarForma(est, 'grupo-en-tuberia', `${segs[k].texto} … ${segs[k + 1].texto}`);
      }
      const sigue = segs[k + 1];
      const cierraAca = (g) => !sigue || !(sigue.grupos || []).some((x) => x.id === g.id);
      const tubo = (sep) => sep === '|' || sep === '|&';
      // el grupo cierra justo antes del `|`, o antes de sus redirecciones y el `|` (`{ …; } 2>/dev/null | x`)
      const conRedirecciones = segs[k].sep === ')' && !!sigue && tubo(sigue.sep) && soloRedirecciones(sigue.texto);
      if ((tubo(segs[k].sep) || conRedirecciones) && suyos.some(cierraAca)) {
        const recibe = segs[k + (conRedirecciones ? 2 : 1)];
        anotarForma(est, 'grupo-en-tuberia', `${segs[k].texto} … | ${recibe ? recibe.texto : ''}`);
      }
    }
  }
  const aparte = segmentsApart(segs);
  let anterior = null;
  let cadenaConCd = false;                                   // un `cd x &&` de este texto, y la cadena de `&&` sigue
  // lo que imprimieron hasta acá los comandos de este texto: es lo que escribe un grupo o un subshell redirigido
  // (`{ echo a; echo b; } > x.sh`), que el partidor deja como un comando sin programa detrás del `)`
  const impresos = [];
  for (let k = 0; k < segs.length; k++) {
    const propia = k > 0 && segs[k - 1].sep === '|';
    if (propia) {
      const m = marcaDeCompuesto(segs[k].texto);
      const escrito = m && compuestos.escritos ? compuestos.escritos[m.n] : undefined;
      est.etapasPorTuberia.push({ texto: escrito !== undefined ? [escrito, m.resto].filter(Boolean).join(' ') : segs[k].texto, via });
    }
    const porTuberia = propia || !!tuberia;
    // lo que imprime la etapa de antes, o «no se sabe» (`curl … | bash`): nunca «nada»; adentro de un compuesto que
    // recibe la tubería, la entrada de afuera
    const entrada = propia ? (anterior && anterior.imprime) || { texto: null } : tuberia || null;
    const ahora = segs[k].grupos || [];
    cerrarGrupos(ahora);
    for (const g of ahora) if (!grupos.some((x) => x.id === g.id)) grupos.push({ ...g, antes: est.carpetaSiSale });
    const marca = marcaDeCompuesto(segs[k].texto);
    if (marca && compuestos[marca.n] !== undefined) {
      // lo que recibe una tubería corre en otro shell: su `cd` no le cambia la carpeta «si sale» a lo que sigue
      const siSale = est.carpetaSiSale;
      // y sus asignaciones no le llegan al shell de afuera: lo de adentro cuenta como aparte
      est.enTuberia = (est.enTuberia || 0) + 1;
      try { leerSegmentos(compuestos[marca.n], via, hondo + 1, est, cuerpos, entrada || { texto: null }); } finally { est.enTuberia -= 1; }
      est.carpetaSiSale = siSale;
      // sus redirecciones (`… done > x`) escriben como las de cualquier comando
      if (marca.resto) leerSegmento({ ...segs[k], texto: marca.resto, grupos: [] }, { via, hondo, est, cuerpos, entrada: null, previo: '', hayGrupo, porTuberia: false, leidas });
      anterior = { imprime: null, corrioLaEntrada: true, pendientes: [] };
      continue;
    }
    // la carpeta de un `cd x &&` vale mientras siga la cadena de `&&` (o una tubería adentro de ella): después de otro
    // separador, lo que sigue corre también si el cd falló (T-1010)
    if (cadenaConCd && k > 0 && !['&&', '|', '|&'].includes(segs[k - 1].sep)) { est.carpeta = null; cadenaConCd = false; }
    // un bucle con un `cd` adentro: en la segunda vuelta el `cd` sale desde otra carpeta, y lo de antes del `cd` corre en
    // otra; adentro y después del bucle, la carpeta no se sabe (T-1010)
    if (ABRE_BUCLE.test(segs[k].texto) && bucleConCd(segs, k)) { est.carpeta = null; est.carpetaSiSale = null; }
    const trasCd = est.trasCdQuePuedeFallar;
    // un comando de fondo (`bash x.sh & echo … > x.sh`, también adentro de un subshell) y las etapas de una tubería
    // corren al mismo tiempo: el orden no se sabe
    if (segs[k].sep === '&' || segs[k].sep === '|') est.sinOrden = true;
    const r = leerSegmento(segs[k], { aparte: aparte[k] || est.enTuberia > 0, via, hondo, est, cuerpos, entrada, previo: k ? segs[k - 1].sep : '', hayGrupo, porTuberia, leidas, impresos, recibe: segs[k + 1] ? segs[k + 1].texto : '' });
    if (est.cdEnCadena) { cadenaConCd = true; est.cdEnCadena = false; }
    if (r.imprime && (typeof r.imprime.texto === 'string' || typeof r.imprime.aprox === 'string')) impresos.push(r.imprime);
    if (trasCd && trasCd === est.trasCdQuePuedeFallar) {
      // lo que corrió fue el `||` de un `cd`: si salió del shell, el resto corre en la carpeta nueva; si no, dudosa
      const ultimo = est.comandos[est.comandos.length - 1];
      est.carpeta = ultimo && (ultimo.programa === 'exit' || ultimo.programa === 'return') ? trasCd.nueva : null;
      est.trasCdQuePuedeFallar = null;
    }
    // el cuerpo que la etapa de antes pasó por la tubería es texto, salvo que esta etapa lo corra
    if (anterior && anterior.pendientes.length && !(porTuberia && r.corrioLaEntrada)) est.textos.push(...anterior.pendientes);
    anterior = r;
  }
  if (anterior && anterior.pendientes.length) est.textos.push(...anterior.pendientes);
  cerrarGrupos([]);
  for (const x of sustitucionesQueCorren(sin)) {
    // (sin los blancos de las puntas: `$( a ` sin cerrar, por la palabra y por el segmento, es la misma sustitución, y
    // leerla dos veces en cada nivel se acumula)
    if (!leidas.has(x.trim())) enOtroShell(est, () => leerTexto(x, 'sustitucion', nivelDeSustitucion(sin, x, hondo), est, cuerpos));
  }
}

/**
 * La marca de un compuesto que recibe una tubería (`__COMPUESTO__n__`), sola o con redirecciones detrás (`… 2>/dev/null`):
 * `{ n, resto }`. null si el segmento no es eso.
 */
/** ¿El segmento es sólo redirecciones (lo que sigue al cierre de un grupo: `2>/dev/null`), o está vacío? */
function soloRedirecciones(texto) {
  const t = String(texto).trim();
  if (!t) return true;
  // (la marca de un heredoc cuenta como redirección: `{ …; } <<E | x`. Si no se puede partir, no es «sólo
  // redirecciones»: ese segmento se lee en su propio turno, y un comando que no se puede leer ahí queda como duda)
  try { const p = parseSimpleCommand(t); return !p.words.some((w) => !MARCA_DE_HEREDOC.test(w)) && !p.assignments.length && (p.redirections.length > 0 || p.words.length > 0); } catch { return false; }
}

function marcaDeCompuesto(texto) {
  // (la redirección puede ir pegada al cierre: `)>/dev/null`, `}2>&1`; lo que sigue tiene que ser una, revisión de Fable)
  const m = /^__COMPUESTO__(\d+)__([\s\S]*)$/.exec(String(texto).trim());
  if (!m) return null;
  const resto = m[2].trim();
  if (resto && !/^(?:\d*(?:[<>]|>>|<<<?|>&|<&)|&>>?)/.test(resto)) return null;
  return { n: Number(m[1]), resto };
}

const ABRE_COMPUESTO = { '{': '}', '(': ')', if: 'fi', while: 'done', until: 'done', for: 'done', select: 'done', case: 'esac' };

/**
 * Saca del texto lo que recibe una tubería y es compuesto (`| { …; }`, `| ( … )`, `| while …; done`, `| if …; fi`,
 * `| case … esac`) y lo deja como `__COMPUESTO__n__`; el cuerpo va a `compuestos[n]`. Fuera de comillas y de
 * sustituciones. Sin cierre, el texto queda como estaba.
 */
// los modificadores de zsh delante de un comando: lo que sigue lo corre el mismo shell
const MODIFICADORES_DE_ZSH = new Set(['noglob', 'nocorrect', '-']);

// un segmento que abre un bucle (`for …`, `do while …`), uno que lo cierra y uno que cambia de carpeta
const ABRE_BUCLE = /^\s*(?:(?:do|then|else|elif|!|\{|\()\s*)*(?:for|while|until|select)(?=[\s;(]|$)/;
const CIERRA_BUCLE = /^\s*done(?=[\s;&|)<>]|$)/;
const CAMBIA_CARPETA = /^\s*(?:(?:do|then|else|elif|if|while|until|!|\{|\()\s*)*(?:[A-Za-z_]\w*=\S*\s+)*(?:(?:builtin|command|noglob|nocorrect|-)\s+)*(?:cd|pushd|popd)(?=[\s;&|)]|$)/;

/** ¿El bucle que abre en el segmento `k` tiene un `cd`, `pushd` o `popd` adentro (hasta su `done`, o hasta el final)? */
function bucleConCd(segs, k) {
  let hondo = 0;
  for (let j = k; j < segs.length; j++) {
    const t = segs[j].texto;
    if (ABRE_BUCLE.test(t)) hondo++;
    if (CAMBIA_CARPETA.test(t.replace(ABRE_BUCLE, '')) || CAMBIA_CARPETA.test(t)) return true;
    if (CIERRA_BUCLE.test(t) && --hondo <= 0) return false;
  }
  return false;
}

function compuestosTrasTuberia(texto, compuestos) {
  if (!texto.includes('|')) return texto;                          // sin tubería no hay compuesto que la reciba
  const f = posicionesFueraDeComillas(texto);
  // (el mapa de cierres una vez, y sólo si hay un `$(`: buscarlo por cada `$(` compara el texto entero con la clave de
  // la caché)
  const cierres = texto.includes('$(') ? mapaDeCierres(texto) : new Map();
  const cierre = (k) => (cierres.has(k) ? cierres.get(k) : -1);
  let out = '';
  let desde = 0;
  for (let i = 0; i < texto.length; i++) {
    if (!f(i)) continue;
    if (texto[i] === '$' && texto[i + 1] === '(') { const k = cierre(i + 1); if (k > 0) { i = k; continue; } }
    if (texto[i] === '`') { const k = texto.indexOf('`', i + 1); if (k > 0) { i = k; continue; } }
    if (texto[i] !== '|' || texto[i + 1] === '|' || texto[i - 1] === '|' || texto[i - 1] === '>') continue;
    let j = i + 1;
    if (texto[j] === '&') j++;
    while (j < texto.length && /\s/.test(texto[j])) j++;
    const abre = /^(?:\{(?=\s)|\(|(?:if|while|until|for|select|case)(?=[\s;]))/.exec(texto.slice(j, j + 8));
    if (!abre) continue;
    const fin = finDelCompuesto(texto, j, f, cierre);
    if (fin < 0) continue;
    // `((…))` es una cuenta sólo si el `(` de adentro cierra justo antes del de afuera; si no (`((cat x); bash)`), bash lo
    // corre como dos subshells y todo lo de adentro lee la tubería (T-1010)
    if (texto[j + 1] === '(' && finDelCompuesto(texto, j + 1, f, cierre) === fin - 1) continue;
    const llave = abre[0] === '{' || abre[0] === '(';
    compuestos.push(llave ? texto.slice(j + 1, fin - 1) : texto.slice(j, fin));
    (compuestos.escritos || (compuestos.escritos = []))[compuestos.length - 1] = texto.slice(j, fin);   // como está escrito
    out += `${texto.slice(desde, j)}__COMPUESTO__${compuestos.length - 1}__`;
    desde = fin;
    i = fin - 1;
  }
  return out + texto.slice(desde);
}

/** Dónde termina el compuesto que abre en `j` (justo después de su cierre), o -1. Fuera de comillas y sustituciones. */
function finDelCompuesto(texto, j, f, cierre) {
  const pila = [];
  const borde = (k) => k < 0 || k >= texto.length || /[\s;&|()]/.test(texto[k]);
  // detrás de un cierre puede ir pegada una redirección (`}>/dev/null`, `done<x`): también es borde
  const bordeTras = (k) => borde(k) || /[<>]/.test(texto[k]);
  // un cierre cuenta sólo donde empieza un comando (tras `;`, un salto, `&` o `|`): en `echo done` es una palabra
  // tras otro cierre (`fi fi`, `} }`) o tras `)` (`(bash) done`) también; un `;` escapado o el `|`/`&` de una
  // redirección (`>| done`, `>& done`) no son separadores
  // lo anterior a `k` saltando blancos; una barra con salto (`| \⏎`) es un blanco más
  const atras = (k) => {
    let a = k - 1;
    for (;;) {
      if (a >= j && /[ \t]/.test(texto[a])) { a--; continue; }
      if (a > j && texto[a] === '\n' && texto[a - 1] === '\\' && !isEscaped(texto, a - 1)) { a -= 2; continue; }
      return a;
    }
  };
  const enComando = (k) => {
    const a = atras(k);
    if (a < j) return true;
    if (!f(a) || isEscaped(texto, a)) return false;
    // sólo el `)` de una subshell o del patrón de un `case`: el de un `$(…)` no termina un comando
    if (texto[a] === ')') return cierresDeGrupo.has(a);
    if (/[|&]/.test(texto[a]) && /[<>]/.test(texto[a - 1] || '')) return false;
    if (/[;\n&|]/.test(texto[a])) return true;
    const m = /(?:^|[\s;&|()])(fi|done|esac|\})$/.exec(texto.slice(Math.max(j, a - 5), a + 1));
    return !!m && enComando(a + 1 - m[1].length);
  };
  const cierresDeGrupo = new Set();
  // una apertura cuenta sólo donde empieza un comando: tras un separador, `(`, o una palabra que abre (`then for`, `do
  // if`, `! while`); en `echo waiting for $a` es una palabra
  const abreEnComando = (k) => {
    if (enComando(k)) return true;
    const a = atras(k);
    if (a >= j && texto[a] === '(' && f(a) && !isEscaped(texto, a)) return true;
    const m = /(?:^|[\s;&|()])(then|do|else|elif|if|while|until|!|\{|time)$/.exec(texto.slice(Math.max(j, a - 6), a + 1));
    return !!m && abreEnComando(a + 1 - m[1].length);
  };
  // dentro de un `case`, una palabra seguida de `)` es un patrón (`done) …;;`), no un cierre
  const esPatron = (k, arriba) => arriba === 'case' && /^[ \t]*[)|]/.test(texto.slice(k));
  for (let i = j; i < texto.length; i++) {
    if (!f(i)) continue;
    const c = texto[i];
    if (c === '$' && texto[i + 1] === '(') { const k = cierre(i + 1); if (k > 0) { i = k; continue; } }
    if (c === '`') { const k = texto.indexOf('`', i + 1); if (k > 0) { i = k; continue; } }
    const arriba = pila[pila.length - 1];
    if (c === '(') { pila.push('('); continue; }
    if (c === ')') {
      if (arriba === 'case') { cierresDeGrupo.add(i); continue; }      // el patrón de un `case`
      if (arriba === '(') { pila.pop(); cierresDeGrupo.add(i); if (!pila.length) return i + 1; }
      continue;
    }
    if ((c === '{' || c === '}') && borde(i - 1) && (c === '{' ? borde(i + 1) : bordeTras(i + 1) && enComando(i) && !esPatron(i + 1, arriba))) {
      if (c === '{') { if (i === j || abreEnComando(i)) pila.push('{'); }
      else if (arriba === '{') { pila.pop(); if (!pila.length) return i + 1; }
      continue;
    }
    if (!/[a-z]/.test(c) || !borde(i - 1)) continue;
    const m = /^[a-z]+/.exec(texto.slice(i, i + 8));
    const palabra = m[0];
    if (!(/^(?:fi|done|esac)$/.test(palabra) ? bordeTras : borde)(i + palabra.length)
      || (/^(?:fi|done|esac)$/.test(palabra) && (!enComando(i) || (palabra !== 'esac' && esPatron(i + palabra.length, pila[pila.length - 1]))))) { i += palabra.length - 1; continue; }
    if (ABRE_COMPUESTO[palabra] && palabra !== '{' && palabra !== '(') { if (i === j || abreEnComando(i)) pila.push(palabra); }
    else if (palabra === 'fi' || palabra === 'done' || palabra === 'esac') {
      const k = pila.map((x) => ABRE_COMPUESTO[x]).lastIndexOf(palabra);
      if (k >= 0) { pila.length = k; if (!pila.length) return i + palabra.length; }
    }
    i += palabra.length - 1;
  }
  return -1;
}

/**
 * Lee un comando simple. Devuelve `{ imprime, corrioLaEntrada, pendientes }`: lo que imprime si se sabe (para la etapa
 * que sigue en la tubería), si corrió como comandos lo que le llegó por la entrada, y los cuerpos de heredoc que pasó
 * por la tubería (son texto salvo que la etapa que sigue los corra).
 */
/**
 * Si el comando puede no correr o corre aparte (detrás de `&&`, `||`, `|`, `&`, en un grupo dudoso), lo que corre
 * adentro de él (`cd x && eval 'R=/a'`) también: mientras se lee, sus asignaciones cuentan como aparte. Las del
 * comando mismo se deciden con su `aparte` y su `previo`, como siempre.
 */
function leerSegmento(seg, o) {
  const dudoso = !!o.aparte || (o.previo !== '' && o.previo !== ';' && o.previo !== undefined);
  if (!dudoso) return leerUnSegmento(seg, o);
  o.est.enTuberia = (o.est.enTuberia || 0) + 1;
  try { return leerUnSegmento(seg, o); } finally { o.est.enTuberia -= 1; }
}

function leerUnSegmento(seg, { aparte, via, hondo, est, cuerpos, entrada, previo, hayGrupo, porTuberia, leidas, impresos, recibe }) {
  const nada = { imprime: null, corrioLaEntrada: false, pendientes: [] };
  // `function f { …; }` (sin paréntesis): el partidor no abre el grupo, y su cuerpo queda pegado al nombre. Se lee lo
  // que sigue a la llave como comandos (puede correr después, si alguien llama a la función)
  const funcion = /^\s*function\s+[^\s(){}]+\s*(?:\(\s*\))?\s*\{([\s\S]*)$/.exec(seg.texto);
  // el cuerpo de una función corre cuando alguien la llama, después de lo que sigue: el orden escrito no es el de correr
  if (funcion || /^\s*[^\s(){}=]+\s*\(\s*\)/.test(seg.texto)) est.sinOrden = true;
  if (funcion) {
    const nombre = /^\s*function\s+([^\s(){}]+)/.exec(seg.texto);
    if (nombre && est.funciones) est.funciones.add(nombre[1]);
    anotarForma(est, 'funcion', seg.texto);
    const siSale = est.carpetaSiSale;                              // corre si alguien la llama: no cambia lo que sigue
    leerTexto(funcion[1].replace(/\}\s*$/, ''), via, hondo + 1, est, cuerpos);
    est.carpetaSiSale = siSale;
    return nada;
  }
  let parsed;
  try { parsed = parseSimpleCommand(seg.texto); } catch { est.dudas.push('un comando simple que no se pudo leer'); return nada; }
  try { applyAssignments(est.ctx, parsed, { previousSep: previo, apart: aparte }); } catch { /* sin variables: quedan desconocidas */ }
  // en un bucle, lo que corre en una vuelta puede ser lo que se escribió en la anterior; `trap` corre su texto al final
  if (parsed.reserved.some((w) => ['do', 'while', 'until'].includes(w)) || ['for', 'select', 'while', 'until', 'trap', 'repeat', 'coproc'].includes(parsed.words[0])) est.sinOrden = true;
  // lo que corre adentro: las sustituciones de las palabras, de las asignaciones y de las redirecciones (antes del comando)
  // una etapa que recibe la tubería sin programa (`| x=$(bash)`): sus sustituciones leen esa entrada
  const sinPrograma = !parsed.words.some((w) => !MARCA_DE_HEREDOC.test(w));
  const enPalabras = new Set(parsed.words);
  const subindices = [];
  for (const it of lexWords(seg.texto)) {
    const m = it.type === 'word' && !enPalabras.has(it.raw) ? ASIGNACION.exec(it.raw) : null;
    if (m && m[2]) subindices.push(m[2]);
  }
  for (const raw of [...parsed.words, ...subindices, ...parsed.assignments.map((a) => a.raw), ...parsed.redirections.map((r) => r.target || '')]) {
    for (const s of sustitucionesQueCorren(raw)) {
      if (leidas) leidas.add(s.trim());
      const nivel = nivelDeSustitucion(raw, s, hondo);
      if (porTuberia) enOtroShell(est, () => leerSegmentos(s, 'sustitucion', nivel, est, cuerpos, entrada || { texto: null }));
      else enOtroShell(est, () => leerTexto(s, 'sustitucion', nivel, est, cuerpos));
    }
  }
  if (porTuberia && sinPrograma && !parsed.words.length && ![...subindices, ...parsed.assignments.map((a) => a.raw)].some((x) => sustitucionesQueCorren(x).length)) {
    est.dudas.push('la etapa que recibe por la tubería no tiene programa');
  }
  // los heredocs del comando (por su marca, y los que siguen en la línea por su `<<`): la entrada es el último
  const suyos = [];
  const crudas = [];
  for (const w of parsed.words) {
    const m = MARCA_DE_HEREDOC.exec(w);
    if (m) { if (cuerpos[Number(m[1])]) suyos.push(cuerpos[Number(m[1])]); continue; }
    crudas.push(w);
  }
  // `time -p cmd`: las opciones de la palabra reservada `time` no son el programa
  if (parsed.reserved.includes('time')) while (crudas.length && /^-/.test(crudas[0])) crudas.shift();
  for (const r of parsed.redirections) {
    if ((r.op === '<<' || r.op === '<<-') && cuerpos.seguidores && cuerpos.siguiente < cuerpos.seguidores.length) suyos.push(cuerpos.seguidores[cuerpos.siguiente++]);
  }
  const heredoc = suyos.length ? suyos[suyos.length - 1] : null;
  for (const h of suyos.slice(0, -1)) est.textos.push(h.cuerpo);
  let alEntrar = entrada;
  if (heredoc) alEntrar = cuerpoDelHeredoc(heredoc, est);
  for (const r of parsed.redirections) {
    if (r.target === null) continue;
    if (r.op === '<<<') {
      const p = palabraDelShell(r.target, est);
      alEntrar = p.conocida ? { texto: p.textos.join(' '), parcial: null } : { texto: null, parcial: p.parcial, aprox: sinComillasDeBorde(r.target) };
    } else if (r.op === '<' && r.target !== '/dev/null') {
      const p = palabraDelShell(r.target, est);
      alEntrar = p.conocida && p.textos.length === 1 ? { archivos: [p.textos[0]] } : { texto: null };
    }
  }
  // las palabras del shell, con sus crudas al lado (una llave da varias)
  const palabras = [];
  const crudasDe = [];
  for (const raw of crudas) {
    const p = palabraDelShell(raw, est);
    for (const t of p.textos) { palabras.push(t); crudasDe.push({ raw, patron: p.patron, parcial: p.parcial, varios: !!p.varios }); }
  }
  // las palabras como están escritas: todas menos las redirecciones (con su destino), las marcas de heredoc, y las
  // asignaciones y palabras reservadas de adelante (`then A=1 cmd`); `export Z=1` conserva su `Z=1`
  const escritas = [];
  {
    const items = lexWords(seg.texto);
    let trasTime = false;                                   // las opciones de la palabra reservada `time` (`time -p`)
    for (let k = 0; k < items.length; k++) {
      const it = items[k];
      if (it.type === 'redir') { if (items[k + 1] && items[k + 1].type === 'word') k++; continue; }
      if (MARCA_DE_HEREDOC.test(it.raw)) continue;
      // (también cuando `time` va detrás de una asignación y es el programa: `A=1 time -p cmd`, revisión de Fable)
      if (!escritas.length && trasTime && /^-/.test(it.raw)) {
        // (con el valor de las que lo llevan: `time -o t.log cmd`, `time -f %e cmd`)
        if (/^(?:-[of]|--output|--format)$/.test(it.raw) && items[k + 1] && items[k + 1].type === 'word') k++;
        continue;
      }
      if (!escritas.length && (ASIGNACION.test(it.raw) || RESERVADAS.has(it.raw))) { if (it.raw === 'time') trasTime = true; continue; }
      escritas.push(it.raw);
    }
  }
  const escrito = { crudas: escritas, asignaciones: parsed.assignments.filter((a) => !a.builtin).map((a) => ({ nombre: a.name, valor: a.raw })), heredoc: heredoc ? heredoc.cuerpo : null };
  // (si una forma ni se pudo mirar, queda del lado que frena)
  // (la causa queda entre las dudas, para que un error del lector no se vea sólo como un «eval» que no está)
  try { formasDelComando(seg, parsed, palabras, { via, est, haciaTuberia: seg.sep === '|' || seg.sep === '|&', recibe, previo }); } catch (e) {
    anotarForma(est, 'eval', seg.texto);
    est.dudas.push(`no se pudieron mirar las formas de un comando (${e && e.message ? e.message : e})`);
  }
  const dudasAntes = est.dudas.length;
  const r = clasificar(palabras, crudasDe, { via, viaDelTexto: via, hondo, est, alEntrar, hayGrupo, sep: seg.sep, previo, cuerpos, escrito, porTuberia: !!porTuberia }) || {};
  // un texto que corre y no se sabe, con cualquier corredor que el lector conoce (`trap`, `watch`, `ssh`, `su -c`,
  // `pwsh -c`, `bash <(…)`…): la duda es la forma. `eval` y `source` tienen la suya; los demás, la de `bash -c`
  for (const d of est.dudas.slice(dudasAntes)) {
    const m = /^el texto que corre (.+) no se sabe$/.exec(d);
    if (m) anotarForma(est, m[1] === 'eval' ? 'eval' : m[1] === 'source' ? 'source' : 'shell-c', seg.texto);
    else if (/^el guion que corre .+ sale de una sustitución/.test(d)) anotarForma(est, 'shell-c', seg.texto);
  }
  const imprime = r.imprime || null;
  // un comando sin programa detrás del `)` es la redirección de un grupo: escribe lo que imprimieron los de adentro
  const grupo = !palabras.length && previo === ')' && impresos && impresos.length ? impresos : null;
  const delGrupo = grupo && grupo.every((x) => typeof x.texto === 'string') ? grupo.map((x) => x.texto).join('\n') : null;
  const aproxDelGrupo = grupo && delGrupo === null ? grupo.map((x) => (typeof x.texto === 'string' ? x.texto : x.aprox)).join('\n') : null;
  // lo que el comando escribe a un archivo por sus redirecciones (con lo que imprime, si se sabe)
  for (const x of parsed.redirections) {
    if (!x.write || x.target === null) continue;
    const salidaNormal = x.fd === null || x.fd === '1' || /^&/.test(x.op);   // `2> x` escribe los errores, no lo impreso
    const impreso = imprime && typeof imprime.texto === 'string' ? imprime.texto : delGrupo;
    const aproximado = imprime && typeof imprime.aprox === 'string' ? imprime.aprox : aproxDelGrupo;
    escribir(x.target, x.op, salidaNormal ? impreso : null, est, undefined, salidaNormal ? aproximado : undefined);
  }
  // el cuerpo de un heredoc que no se corre es texto; si pasa por la tubería, lo decide la etapa que sigue
  const pendientes = [];
  if (heredoc && !r.corrioLaEntrada) {
    if (seg.sep === '|' && r.pasaLaEntrada) pendientes.push(heredoc.cuerpo);
    else est.textos.push(heredoc.cuerpo);
  }
  return { imprime, corrioLaEntrada: !!r.corrioLaEntrada, pendientes };
}

/** Los textos de las sustituciones que corren comandos: una cuenta `$((…))` no corre, pero sus `$(…)` sí. */
/**
 * El nivel con que se lee una sustitución `s` sacada de `texto`. Una sin cerrar (`$(`, `<(`, `>(`, `=(` o una comilla
 * invertida, y el texto termina adentro) es un error de sintaxis: el shell no corre el comando. Se lee igual, una vez y
 * sin bajar a las que tiene adentro, que son el mismo resto del texto: leerlo en cada nivel multiplicaba el costo por
 * seis (150 KB de `>$(`).
 */
function nivelDeSustitucion(texto, s, hondo) {
  const t = String(texto);
  const sinCerrar = s.length > 0 && t.endsWith(s) && /(?:[$<>=]\(|`)$/.test(t.slice(0, t.length - s.length));
  return sinCerrar ? Math.max(hondo + 1, LECTURA_MAX_HONDO) : hondo + 1;
}

function sustitucionesQueCorren(raw, hondo = 0) {
  const out = [];
  // `cat =(cmd)` (zsh): corre el comando y pasa un archivo con lo que imprime
  if (/^=\(/.test(String(raw))) { const k = cierreDe(String(raw), 1); if (k > 1) out.push(String(raw).slice(2, k)); }
  for (const s of substitutions(raw)) {
    if (/^\([\s\S]*\)$/.test(s) && cierreDe(s, 0) === s.length - 1 && hondo < 8) out.push(...sustitucionesQueCorren(s.slice(1, -1), hondo + 1));
    else out.push(s);
  }
  return out;
}

/** Lo que corre en otro shell (`bash -c`, una sustitución, `ssh`…) no le cambia la carpeta al resto del comando. */
const adentroDe = (est) => (est.adentro ? { adentro: true } : {});

function enOtroShell(est, fn, carpeta, opciones) {
  const antes = est.carpeta;
  const siSale = est.carpetaSiSale;
  if (carpeta !== undefined) { est.carpeta = carpeta; est.carpetaSiSale = carpeta; }
  const ctx = opciones && opciones.sameShell ? null : est.ctx;
  if (ctx) (ctx.otherShells = ctx.otherShells || []).push(new Map());
  try { return fn(); } finally {
    est.carpeta = antes; est.carpetaSiSale = siSale;
    if (ctx) keepOuterValues(ctx, ctx.otherShells.pop());
  }
}

/**
 * Adentro de otro shell (`enOtroShell`), antes de tocar una variable o un arreglo: anota lo que valía, una vez por nombre.
 * Afuera de otro shell no hace nada.
 */
function noteOuter(ctx, mapa, nombre) {
  const frames = ctx.otherShells;
  if (!frames || !frames.length) return;
  const which = mapa === ctx.arrays ? 'arrays' : 'vars';
  const key = `${which} ${nombre}`;
  const top = frames[frames.length - 1];
  if (!top.has(key)) top.set(key, { which, nombre, had: Object.prototype.hasOwnProperty.call(mapa, nombre), value: mapa[nombre] });
}

/**
 * Lo que se asigna en otro shell (`$(J=/a)`, `bash -c 'J=/a'`) no le llega al de afuera. La lectura de siempre lo deja
 * como hasta ahora; si cambió algo, pide la segunda lectura, y en ella cada variable que cambió vale lo de antes junto
 * con lo nuevo: lo de antes en el comando o, si no tenía, lo del ambiente o «no sé». Mira sólo lo que `noteOuter` anotó,
 * y le pasa lo anotado al shell de afuera si también es otro.
 */
function keepOuterValues(ctx, frame) {
  const frames = ctx.otherShells || [];
  const outerFrame = frames.length ? frames[frames.length - 1] : null;
  for (const [key, e] of frame) {
    if (outerFrame && !outerFrame.has(key)) outerFrame.set(key, e);
    const mapa = ctx[e.which] || {};
    if (Object.prototype.hasOwnProperty.call(mapa, e.nombre) === e.had && mapa[e.nombre] === e.value) continue;
    ctx.mayNotRun = true;
    if (!ctx.keepPrior) continue;
    const fromEnv = e.which === 'vars' && ctx.env && Object.prototype.hasOwnProperty.call(ctx.env, e.nombre);
    const prev = e.had ? [].concat(e.value) : [fromEnv ? escLit(ctx.env[e.nombre]) : DESCONOCIDO];
    mapa[e.nombre] = [...new Set([...prev, ...[].concat(mapa[e.nombre] || [])])];
    ctx[e.which] = mapa;
  }
}

function anotarRuta(nombreCrudo, est) {
  const p = palabraDelShell(nombreCrudo, est);
  if (p.conocida && p.textos.length === 1) return lugarDe(p.textos[0], est, String(nombreCrudo));
  return { ruta: null, nombre: String(nombreCrudo), patron: p.patron === '*' ? null : p.patron, crudo: String(nombreCrudo) };
}

// los aparatos que no son archivos: escribirles no deja nada que se pueda correr después
const NO_SON_ARCHIVOS = /^\/dev\/(?:null|stdout|stderr|tty|fd\/\d+)$/;

function escribir(nombreCrudo, como, texto, est, yaLeido, aprox) {
  const lugar = yaLeido || anotarRuta(nombreCrudo, est);
  if (lugar.nombre && NO_SON_ARCHIVOS.test(lugar.nombre)) return;
  // `cruda`: el destino de una redirección como se escribió (con sus comillas y sus variables), para quien lo lee así
  est.escrituras.push({ ...lugar, como, texto, ...(texto === null && typeof aprox === 'string' ? { aprox } : {}), paso: est.paso++,
    ...(nombreCrudo !== null && nombreCrudo !== undefined ? { cruda: String(nombreCrudo) } : {}), ...adentroDe(est) });
}

function correr(nombreCrudo, como, porShell, est, yaLeido) {
  const lugar = yaLeido || anotarRuta(nombreCrudo, est);
  if (!lugar.ruta && !lugar.nombre && !lugar.patron) est.dudas.push(`un archivo que se corre (${como}) y no se sabe cuál`);
  // un shell que corre un archivo que no está nombrado entero (`bash $f`, `source "$F"`): una forma sin leer (7b)
  if (porShell && !lugar.ruta && (!lugar.nombre || lugar.patron || /[$`]/.test(String(lugar.nombre)))) {
    anotarForma(est, como === 'source' ? 'source' : como === 'eval' ? 'eval' : 'shell-c', `${como} ${lugar.nombre || nombreCrudo || '<no se sabe>'}`);
  }
  est.corridos.push({ ...lugar, como, porShell, paso: est.paso++, ...adentroDe(est) });
}

/**
 * Un archivo ya leído como palabra del shell (no cruda): su lugar. Uno que no se sabe no es ninguno. `crudo`: la palabra
 * como está escrita, si se sabe (con sus comillas y sus variables sin expandir), o null.
 */
function lugarDe(texto, est, crudo = null) {
  if (texto === null || texto === undefined || texto === '') return { ruta: null, nombre: null, patron: null, crudo };
  return { ruta: rutaCanonica(texto, est.carpeta, est.home, est.plataforma), nombre: texto, patron: null, crudo };
}

/** La palabra `n` como está escrita (`crudas` van al lado de las palabras), sin los `largo` primeros caracteres. */
function crudaDe(crudas, n, largo = 0) {
  const c = crudas && crudas[n] ? String(crudas[n].raw) : null;
  return c !== null && c.length > largo ? c.slice(largo) : null;
}

/** Las palabras como están escritas y las asignaciones de adelante del comando simple (copias: nadie las toca). */
function escritoDe(ctx) {
  const e = ctx.escrito || { crudas: [], asignaciones: [] };
  return { crudas: [...e.crudas], asignaciones: e.asignaciones.map((a) => ({ ...a })), porTuberia: !!ctx.porTuberia,
    ...(typeof e.heredoc === 'string' ? { heredoc: e.heredoc } : {}) };
}

/**
 * Qué hace el comando simple: lo anota y devuelve `{ imprime, corrioLaEntrada, pasaLaEntrada }` (lo que imprime, si se
 * sabe: `{ texto }` o `{ archivos }`; si corrió como comandos lo que le llegó por la entrada; si la pasó tal cual).
 */
function clasificar(palabras00, crudas0, ctx) {
  const { via, hondo, est, alEntrar } = ctx;
  let palabras0 = conProgramaSinDisfraz(palabras00, crudas0, 0);
  // `runuser -c 'texto'` (y `--session-command`) es como `su -c`; sin `-c`, runuser es un envoltorio
  if (palabras0.length && palabras0[0] !== null && programaComun(palabras0[0]) === 'runuser'
    && palabras0.some((x) => x === '-c' || x === '--command' || x === '--session-command')) palabras0 = ['su', ...palabras0.slice(1)];
  const w0 = sinEnvoltorios(palabras0, crudas0);
  const w = w0 && w0.length ? conProgramaSinDisfraz(w0, crudas0, palabras0.length - w0.length) : w0;
  if (w === null || !w.length) return null;
  const crudas = crudas0.slice(palabras0.length - w.length);
  // lo lanza un programa de adelante (`sudo`, `env`, `nice`…): corre en otro proceso. `command`, `builtin`, y los
  // modificadores de zsh (`noglob`, `nocorrect`, `-`) siguen siendo el shell (T-1010: un `cd` así no cambia la carpeta)
  if (w0 && palabras0.length > w0.length && palabras0.slice(0, palabras0.length - w0.length)
    .some((x) => x === null || (!/^-/.test(x) && !/^[A-Za-z_]\w*=/.test(x) && !/^(?:command|builtin|noglob|nocorrect|-)$/.test(nombreDePrograma(x))))) {
    ctx = { ...ctx, cdDeOtro: true };
  }
  // lo escrito de cada palabra, si las palabras son las del final de lo escrito (un envoltorio que parte un texto,
  // `env -S '…'`, arma palabras nuevas: no tienen una escrita cada una)
  const deLoEscrito = w.every((x, n) => x === palabras0[palabras0.length - w.length + n]);
  // (con otro nombre que la función crudaDe, que se usa más abajo en este mismo alcance)
  const crudasDeCadaUna = deLoEscrito ? w.map((_, n) => (crudas[n] ? crudas[n].raw : null)) : null;
  // las asignaciones que un envoltorio pasa al programa (`sudo -E A=b az`, `env A=1 cmd`) también son de adelante
  const delEnvoltorio = palabras0.slice(0, palabras0.length - w.length)
    .map((x, k) => ({ x, raw: crudas0[k] ? crudas0[k].raw : x }))
    .filter(({ x, raw }) => /^[A-Za-z_]\w*=/.test(x !== null ? x : raw))
    // el nombre, de la palabra ya leída (sin sus comillas: `env 'CI=true'`); de la escrita sólo si el valor no se sabe
    // y el valor escrito de modo que valga lo mismo: cortado de la escrita si empieza con el nombre sin comillas
    // (`env A="b c"`); si las comillas tapan el `=` (`env 'CI=true'`), el valor ya leído entre comillas simples (T-1010)
    .map(({ x, raw }) => {
      const n = x !== null ? x : String(raw);
      const nombre = n.slice(0, n.indexOf('='));
      const r = String(raw);
      const valor = x === null || r.startsWith(`${nombre}=`) ? r.slice(r.indexOf('=') + 1) : `'${x.slice(x.indexOf('=') + 1).replace(/'/g, "'\\''")}'`;
      return { nombre, valor };
    });
  if (delEnvoltorio.length) {
    const e = ctx.escrito || { crudas: [], asignaciones: [] };
    ctx = { ...ctx, escrito: { ...e, asignaciones: [...e.asignaciones, ...delEnvoltorio] } };
  }
  const patrones = () => crudas.map((c) => (c ? c.patron : '*'));
  let prog;
  if (w[0] === null) {
    const c0 = crudas[0];
    // `env -S "az … $T"`: el texto que no se sabe entero se parte en lo que se sabe y la palabra que no
    const k = palabras0.length - w.length;
    const delEnv = palabras0.slice(0, k).some((x) => nombreDePrograma(x) === 'env');
    const pegado = /^(?:--split-string=|-[A-Za-z0-9]*S)/;
    const aparte = k > 0 && /^(?:--split-string|-[A-Za-z0-9]*S)$/.test(String(palabras0[k - 1]));
    if (delEnv && c0 && typeof c0.parcial === 'string' && (aparte || pegado.test(c0.raw))) {
      est.dudas.push('el texto que corre env -S no se sabe');
      const texto = aparte ? c0.parcial : c0.parcial.replace(pegado, '');
      const partes = [...tokens(texto).map((x) => (x.includes(DESCONOCIDO) ? null : x)), ...w.slice(1)];
      const suyas = [...tokens(texto).map((x) => ({ raw: x, patron: x.includes(DESCONOCIDO) ? '*' : x, parcial: x })), ...crudas.slice(1)];
      if (partes.length && partes[0] !== null) return clasificar(partes, suyas, ctx);
      est.comandos.push({ programa: null, palabras: partes, via, carpeta: est.carpeta, carpetaSiSale: est.carpetaSiSale, patrones: suyas.map((x) => (x ? x.patron : '*')), paso: est.paso++, crudaDe: crudasDeCadaUna, hondo, ...escritoDe(ctx), ...adentroDe(est) });
      return null;
    }
    // `"$D/x.sh"`: la carpeta no se sabe, el programa sí (`x.sh`), y corre ese archivo
    prog = c0 && !c0.varios ? nombreVisible(c0.raw, c0.patron) : null;
    if (prog === null) {
      est.dudas.push(`un programa que no se sabe (${c0 ? String(c0.raw).split(DESCONOCIDO).join('<no se sabe>') : '?'})`);
      // puede ser un archivo escrito antes (`F=$(mktemp); echo … > "$F"; "$F"`): se anota como corrido, con su patrón; el
      // corrido y el comando van en el mismo paso
      const pasoDelPrograma = est.paso++;
      { const pat = c0 && c0.patron && c0.patron !== '*' && /[^*]/.test(c0.patron) ? c0.patron : null;
        est.corridos.push({ ruta: null, nombre: c0 ? c0.raw : null, patron: pat, como: 'programa', porShell: true, paso: pasoDelPrograma, ...adentroDe(est) }); }
      est.comandos.push({ programa: null, palabras: w, via, carpeta: est.carpeta, carpetaSiSale: est.carpetaSiSale, patrones: patrones(), paso: pasoDelPrograma, crudaDe: crudasDeCadaUna, hondo, ...escritoDe(ctx), ...adentroDe(est) });
      return null;
    }
    if (ENVOLTORIOS.has(prog)) {
      est.dudas.push(`un ${prog} con la carpeta en una variable (${c0.raw})`);
      correr(null, 'ruta', true, est, { ruta: null, nombre: c0.raw, patron: c0.patron });
      return clasificar([prog, ...w.slice(1)], [{ raw: prog, patron: prog }, ...crudas.slice(1)], ctx);
    }
    est.comandos.push({ programa: prog, palabras: w, via, carpeta: est.carpeta, carpetaSiSale: est.carpetaSiSale, patrones: patrones(), paso: est.paso++, crudaDe: crudasDeCadaUna, hondo, ...escritoDe(ctx), ...adentroDe(est) });
    correr(null, 'ruta', true, est, { ruta: null, nombre: c0.raw, patron: c0.patron });
  } else {
    prog = programaComun(w[0]);
    // `for x in a b`, `case $x in`, `done`, `fi`: no son programas, y sus palabras no corren
    if (NO_SON_PROGRAMAS.has(prog)) return null;
    est.comandos.push({ programa: prog, palabras: w, via, carpeta: est.carpeta, carpetaSiSale: est.carpetaSiSale, paso: est.paso++, crudaDe: crudasDeCadaUna, hondo, ...escritoDe(ctx), ...adentroDe(est) });
  }
  // dónde queda el archivo de la palabra `n` (una que no se sabe, por su patrón)
  const lugarN = (n) => (w[n] !== null && w[n] !== undefined
    ? lugarDe(w[n], est, crudaDe(crudas, n))
    : { ruta: null, nombre: crudas[n] ? crudas[n].raw : null, patron: crudas[n] && crudas[n].patron !== '*' ? crudas[n].patron : null, crudo: crudaDe(crudas, n) });
  // la palabra `n` con un prefijo pegado (`--output=x`, `of=x`): su cola, también como está escrita si empieza igual
  const lugarCola = (n, largo) => {
    const c = crudaDe(crudas, n);
    return lugarDe(w[n].slice(largo), est, c !== null && c.startsWith(w[n].slice(0, largo)) ? c.slice(largo) : null);
  };
  // una palabra que no se sabe (`of=$NADIE/x`) y que como está escrita empieza con `prefijo`: su cola, sin ruta
  const colaDesconocida = (n, prefijo) => {
    const c = w[n] === null ? crudaDe(crudas, n) : null;
    return c !== null && c.startsWith(prefijo) && c.length > prefijo.length ? { ruta: null, nombre: c.slice(prefijo.length), patron: null, crudo: c.slice(prefijo.length) } : null;
  };
  // la forma sin leer (7b) de un texto que corre y no está escrito entero
  const formaDelTextoQueCorre = (como) => {
    const forma = como === 'eval' ? 'eval' : como === 'bash -c' || como === 'shell' ? 'shell-c' : como === 'source' ? 'source' : null;
    if (forma) anotarForma(est, forma, crudas.map((c) => (c ? c.raw : '')).join(' '));
  };
  // un texto que corre otro shell; `eval` corre en el mismo (su `cd` vale para lo que sigue)
  // (`source` también corre en el mismo shell: sus asignaciones le llegan al de afuera, aunque su carpeta se lea aparte)
  const sigue = (texto, como, carpeta) => {
    if (como === 'eval') leerTexto(texto, como, hondo + 1, est);
    else enOtroShell(est, () => leerTexto(texto, como, hondo + 1, est), carpeta, { sameShell: como === 'source' || prog === 'source' || prog === '.' });
  };
  // lo que corre quien recibe una sustitución que lee archivos o un heredoc (`eval "$(cat x)"`, `bash -c "$(cat <<E …)"`)
  const correrLoQueLee = (archivos, como) => {
    if (!Array.isArray(archivos)) {
      const h = ctx.cuerpos && ctx.cuerpos[archivos.heredoc];
      if (h) { est.yaCorrio.add(h.cuerpo); sigue(h.cuerpo, como); } else { est.dudas.push(`el texto que corre ${como} no se sabe`); formaDelTextoQueCorre(como); }
      return;
    }
    // lo que corre sale de un archivo: el texto no está escrito en el comando
    formaDelTextoQueCorre(como);
    for (const a of archivos) correr(a, como, true, est);
  };
  // la palabra `n`, o si no se sabe entera, su texto con la marca de «no sé» donde no se sabe (null si ni eso)
  const parcialDe = (n) => (w[n] !== null ? w[n] : (crudas[n] && typeof crudas[n].parcial === 'string' ? crudas[n].parcial : null));
  const textoDeArgumento = (n, como) => {
    // el texto que corre un shell: el de la palabra si se sabe; si es sólo `$(cat x)`, los archivos que lee
    const archivos = crudas[n] ? archivosDeUnaSustitucion(crudas[n].raw, est) : null;
    if (archivos) { correrLoQueLee(archivos, como); return; }
    if (w[n] === null) {
      est.dudas.push(`el texto que corre ${como} no se sabe`);
      formaDelTextoQueCorre(como);
      if (parcialDe(n) !== null) sigue(parcialDe(n), como);
      return;
    }
    sigue(w[n], como);
  };
  const leeLaEntrada = (como) => {
    if (!alEntrar) return false;
    if (alEntrar.archivos) { for (const a of alEntrar.archivos) correr(null, como, true, est, lugarDe(a, est)); return true; }
    if (typeof alEntrar.texto === 'string') { est.yaCorrio.add(alEntrar.texto); sigue(alEntrar.texto, alEntrar.heredoc ? 'heredoc' : como); return true; }
    est.dudas.push(`lo que le llega a ${prog} por la entrada no se sabe`);
    // un shell que corre lo que le llega por la entrada y no se sabe qué es (`echo $x | bash`, `bash <<< "$x"`): una
    // forma sin leer (7b)
    if (SHELLS_DEL_LECTOR.has(prog)) anotarForma(est, 'shell-c', `${prog}: lo que le llega por la entrada`);
    else if (prog === 'source' || prog === '.') anotarForma(est, 'source', `${prog}: lo que le llega por la entrada`);
    // puede ser un archivo escrito antes (`bash < "$G"`, `cat "$G" | bash`)
    est.corridos.push({ ruta: null, nombre: null, patron: null, como: 'entrada', porShell: !!SHELLS_DEL_LECTOR.has(prog), paso: est.paso++, ...adentroDe(est) });
    if (typeof alEntrar.parcial === 'string') sigue(alEntrar.parcial, alEntrar.heredoc ? 'heredoc' : como);
    return true;
  };

  // un shell: `-c` corre su texto; si no, su archivo; si no, lo que lee por la entrada
  if (SHELLS_DEL_LECTOR.has(prog) || prog === 'fish') {
    let c = false;
    let soloRevisa = false;
    let n = 1;
    for (; n < w.length; n++) {
      const a = w[n];
      if (a === null && c) break;                                   // el texto del `-c`
      // el guion que sale de una sustitución (`bash <(echo …)`): lo lee abajo
      if (a === null && crudas[n] && /^[<=]\(/.test(crudas[n].raw)) break;
      if (a === null) {
        // 9. una palabra que no se sabe donde van las opciones: es el guion (`bash $f`), salvo que después venga un `-c`
        // (`bash $F -c '…'`): entonces puede ser una opción. Se dice, y se lee el texto del `-c`
        const k = w.findIndex((x, j) => j > n && x !== null && /^-[A-Za-z]+$/.test(x) && x.slice(1).includes('c'));
        if (k > 0 && k + 1 < w.length) {
          est.dudas.push(`una opción de ${prog} que no se sabe (${crudas[n] ? crudas[n].raw : '?'})`);
          textoDeArgumento(k + 1, 'bash -c');
          return null;
        }
        break;
      }
      if (a === '--' || a === '-') { n++; break; }
      if (/^[-+][oO]$/.test(a)) { if (w[n + 1] === 'noexec') soloRevisa = true; n++; continue; }
      if (/^--(?:rcfile|init-file)$/.test(a)) { n++; continue; }
      // `--command 'texto'`, `--command='texto'`, `--init-command` y `fish -C`: texto que corre, como `-c`
      if (/^--(?:command|init-command)=/.test(a)) { sigue(a.slice(a.indexOf('=') + 1), 'bash -c'); if (/^--command=/.test(a)) return null; continue; }
      if (a === '--command') { c = true; continue; }
      if (a === '--init-command' || (prog === 'fish' && a === '-C')) { if (n + 1 < w.length) textoDeArgumento(n + 1, 'bash -c'); n++; continue; }
      if (/^--/.test(a)) continue;
      if (/^[-+][A-Za-z]+$/.test(a)) {
        if (a[0] === '-' && a.includes('c')) c = true;
        if (a[0] === '-' && a.includes('n')) soloRevisa = true;
        if (/[oO]/.test(a.slice(1))) { if (w[n + 1] === 'noexec') soloRevisa = true; n++; }
        continue;
      }
      break;
    }
    if (c) { if (n < w.length) textoDeArgumento(n, 'bash -c'); return null; }
    if (n < w.length && w[n] !== null && ES_LA_ENTRADA.test(w[n])) return soloRevisa ? null : { corrioLaEntrada: leeLaEntrada('entrada') };
    if (n < w.length && crudas[n] && /^[<=]\(/.test(crudas[n].raw) && !archivosDeUnaSustitucion(crudas[n].raw, est)) {
      // `bash <(echo …)`: lo que corre es lo que imprime la sustitución
      const impreso = loQueImprimeUnaSustitucion(crudas[n].raw, est);
      if (impreso !== null) { est.yaCorrio.add(impreso); sigue(impreso, 'shell'); }
      else est.dudas.push(`el guion que corre ${prog} sale de una sustitución: no se sabe qué imprime`);
      return null;
    }
    if (n < w.length && !w.slice(1, n).some((x) => x !== null && /^-[A-Za-z]+$/.test(x) && x.slice(1).includes('s'))) {
      const archivos = crudas[n] ? archivosDeUnaSustitucion(crudas[n].raw, est, true) : null;
      if (archivos) correrLoQueLee(archivos, 'shell');
      else if (!soloRevisa) correr(null, 'shell', true, est, lugarN(n));
      return null;
    }
    if (soloRevisa) return null;
    return { corrioLaEntrada: leeLaEntrada('entrada') };
  }
  if (prog === 'eval') {
    const crudo = crudas.slice(1).map((c) => (c ? c.raw : ''));
    const archivos = crudo.length === 1 ? archivosDeUnaSustitucion(crudo[0], est) : null;
    if (archivos) { correrLoQueLee(archivos, 'eval'); return null; }
    if (w.slice(1).some((x) => x === null)) {
      est.dudas.push('el texto que corre eval no se sabe');
      formaDelTextoQueCorre('eval');
      const parcial = w.slice(1).map((x, n) => parcialDe(n + 1));
      if (!parcial.includes(null)) sigue(parcial.join(' '), 'eval');
      return null;
    }
    if (w.length > 1) sigue(w.slice(1).join(' '), 'eval');
    return null;
  }
  if (prog === 'source' || prog === '.') {
    // (`source -- "$F"`: el `--` no es el archivo)
    const a = w[1] === '--' ? 2 : 1;
    if (w.length < a + 1) return null;
    const archivos = crudas[a] ? archivosDeUnaSustitucion(crudas[a].raw, est, true) : null;
    if (archivos) { correrLoQueLee(archivos, 'source'); return null; }
    if (w[a] === '/dev/stdin' || w[a] === '-') return { corrioLaEntrada: leeLaEntrada('entrada') };
    if (w[a] === null) formaDelTextoQueCorre('source');
    correr(null, 'source', true, est, lugarN(a));
    return null;
  }
  if (prog === 'trap') {
    // `trap - EXIT` y `trap '' INT` sacan o ignoran la señal; `trap -p` y `trap -l` sólo muestran
    const n = primerArgumento(w, 1, null);
    if (n && w[1] !== '-' && w[n.n] !== '') textoDeArgumento(n.n, 'trap');
    return null;
  }
  if (prog === 'watch') {
    const n = primerArgumento(w, 1, new Set(['-n', '--interval', '-d', '--differences']));
    if (n && w.slice(n.n).some((x) => x === null)) est.dudas.push('el texto que corre watch no se sabe');
    else if (n) sigue(w.slice(n.n).join(' '), 'watch');
    return null;
  }
  if (prog === 'su') {
    const k = w.findIndex((x) => x === '-c' || x === '--command' || x === '--session-command');
    if (k > 0 && k + 1 < w.length) textoDeArgumento(k + 1, 'su -c');
    else return { corrioLaEntrada: leeLaEntrada('su') };              // `su - <<E`: el shell del otro usuario lee la entrada
    return null;
  }
  // `docker exec`, también con opciones de docker delante (`docker --context x exec …`, T-1010)
  const execEn = prog === 'docker' || prog === 'podman' ? subcomandoDeContenedor(w, 'exec') : -1;
  if (CORREN_OTRO_PROGRAMA.has(prog) && alEntrar && execEn < 0) {
    for (let k = w.length - 1; k > 0; k--) {
      if (w[k] === null || !SHELLS_DEL_LECTOR.has(nombreDePrograma(w[k]))) continue;
      return clasificar(w.slice(k), crudas.slice(k), { ...ctx, via: prog });
    }
  }
  if (execEn > 0) {
    // `docker exec -i c sh <<E`: el comando corre en el contenedor, con la misma entrada
    const p = primerArgumento(w, execEn + 1, new Set(['-u', '-e', '-w', '--user', '--env', '--env-file', '--workdir', '--detach-keys']));
    // (un contenedor que no se sabe, `"$C"`, no cambia lo que corre adentro: se lee igual, revisión de Fable)
    if (p && p.n + 1 < w.length) return clasificar(w.slice(p.n + 1), crudas.slice(p.n + 1), { ...ctx, via: 'docker exec' });
    return null;
  }
  if (prog === 'ssh' || prog === 'autossh' || prog === 'slogin' || prog === 'rsh') {
    const conValor = new Set(['-p', '-i', '-l', '-o', '-F', '-J', '-L', '-R', '-D', '-b', '-c', '-E', '-e', '-I', '-m', '-O', '-Q', '-S', '-W', '-w', '-B', '-M']);
    const host = primerArgumento(w, 1, conValor);
    const remoto = host ? w.slice(host.n + 1) : [];
    // sin comando, o con un shell solo (`ssh h bash`, `ssh h 'bash -s'`), el shell de allá lee la entrada
    // sin comando, o con un shell solo que lee la entrada (`ssh h bash`, `ssh h bash -s`, `ssh h 'sudo sh -s'`)
    const shellRemoto = remoto.every((x) => x !== null) ? /^(?:(?:sudo|exec|env) )?(?:ba|z|da|k|a|mk|tc|c)?sh(?: (-[A-Za-z]+))?$/.exec(remoto.join(' ').trim().replace(/\s+/g, ' ')) : null;
    if (host && (!remoto.length || (shellRemoto && (!shellRemoto[1] || shellRemoto[1].includes('s'))))) {
      return { corrioLaEntrada: enOtroShell(est, () => leeLaEntrada('ssh'), null) };
    }
    if (host && remoto.length) {
      if (remoto.some((x) => x === null)) est.dudas.push('el texto que corre ssh no se sabe');
      else sigue(remoto.join(' '), 'ssh', null);
    }
    return null;
  }
  if (prog === 'xargs' || prog === 'gxargs' || prog === 'xjobs') return leerXargs(w, crudas, ctx);
  const ayuda = { sigue, textoDeArgumento, parcialDe };
  if (LANZADORES_DE_COMANDO.has(prog)) {
    const r = leerLanzador(prog, w, crudas, ctx, ayuda);
    if (r !== undefined) return r;
  }
  if (prog === 'git') leerGit(w, crudas, ctx, ayuda);
  // `cmd /c texto` y `cmd /k texto` (Windows): corre su texto
  if (prog === 'cmd') {
    const k = w.findIndex((x, j) => j > 0 && x !== null && /^\/[ck]$/i.test(x));
    if (k > 0 && k + 1 < w.length) {
      const resto = w.slice(k + 1);
      if (resto.some((x) => x === null)) {
        est.dudas.push('el texto que corre cmd no se sabe');
        const parcial = resto.map((x, j) => parcialDe(k + 1 + j));
        if (!parcial.includes(null)) sigue(parcial.join(' '), 'cmd /c');
      } else sigue(resto.join(' '), 'cmd /c');
    }
    return null;
  }
  // `coproc cmd`: corre el comando, en otro proceso
  if (prog === 'coproc') { if (w.length > 1) clasificar(w.slice(1), crudas.slice(1), { ...ctx, via: 'coproc' }); return null; }
  // `alias g='git push'`: lo que corre después quien llame a `g`
  if (prog === 'alias') {
    for (const a of w.slice(1)) if (a !== null && /^[^=\s]+=/.test(a)) (est.alias || (est.alias = new Map())).set(a.slice(0, a.indexOf('=')), a.slice(a.indexOf('=') + 1));
    return null;
  }
  // `at` y `batch` corren lo que les llega por la entrada (o su `-f archivo`) con sh, después
  if (prog === 'at' || prog === 'batch') {
    const f = w.findIndex((x) => x === '-f');
    if (f > 0 && f + 1 < w.length) { correr(null, prog, true, est, lugarN(f + 1)); return null; }
    if (w.some((x) => x === '-l' || x === '-r' || x === '-d' || x === '-c')) return null;    // listar, borrar, mostrar
    return { corrioLaEntrada: leeLaEntrada(prog) };
  }
  // `security -i` (macOS) lee sus comandos de la entrada
  if (prog === 'security' && w.includes('-i')) { est.dudas.push('security -i lee comandos de la entrada'); return null; }
  // `npx -c 'texto'` y `--call`: corre el texto con un shell
  if (prog === 'npx' || prog === 'pnpx') {
    let k = 1;
    while (k < w.length && w[k] !== null && /^-/.test(w[k]) && w[k] !== '-c' && w[k] !== '--call') k += (w[k] === '-p' || w[k] === '--package') ? 2 : 1;
    if ((w[k] === '-c' || w[k] === '--call') && k + 1 < w.length) { textoDeArgumento(k + 1, 'npx -c'); return null; }
  }
  // `rg --pre cmd`: corre ese programa con cada archivo
  if (prog === 'rg') {
    for (let k = 1; k < w.length; k++) {
      if (w[k] === '--pre' && k + 1 < w.length) clasificar([w[k + 1]], [crudas[k + 1]], { ...ctx, via: 'rg --pre', alEntrar: null });
      else if (w[k] !== null && w[k].startsWith('--pre=')) clasificar([w[k].slice(6)], [null], { ...ctx, via: 'rg --pre', alEntrar: null });
    }
    return null;
  }
  // `tmux new 'cmd'`, `tmux send-keys 'cmd' Enter`: el texto corre en el shell de la ventana
  if (prog === 'tmux') {
    const subs = new Set(['new', 'new-session', 'new-window', 'neww', 'split-window', 'splitw', 'respawn-pane', 'respawnp', 'respawn-window', 'respawnw', 'run-shell', 'run', 'send-keys', 'send']);
    const conValor = new Set(['-s', '-n', '-t', '-c', '-x', '-y', '-F', '-e', '-l', '-p', '-L', '-S', '-f', '-T']);
    let k = 1;
    while (k < w.length && w[k] !== null && /^-/.test(w[k])) k += conValor.has(w[k]) ? 2 : 1;
    if (!subs.has(w[k])) return null;
    for (k++; k < w.length && w[k] !== null && /^-/.test(w[k]); k += conValor.has(w[k]) ? 2 : 1);
    let resto = w.slice(k);
    if (w.slice(1, k).some((x) => x === 'send-keys' || x === 'send')) {
      const TECLA = /^(?:[CMS]-.+|\^.|Enter|KPEnter|Escape|Tab|BTab|BSpace|Space|Up|Down|Left|Right|Home|End|PageUp|PageDown|PgUp|PgDn|IC|DC|F\d+)$/;
      const enter = resto.findIndex((x) => x === 'Enter' || x === 'C-m' || x === 'KPEnter' || x === 'C-j');
      if (enter < 0) return null;                                    // sin Enter no corre nada
      resto = resto.slice(0, enter).filter((x) => x === null || !TECLA.test(x));
    }
    if (resto.some((x) => x === null)) est.dudas.push('el texto que corre tmux no se sabe');
    else if (resto.length) sigue(resto.join(' '), 'tmux');
    return null;
  }
  // `ansible h -m shell -a 'cmd'`: el texto de `-a` corre en la otra máquina
  if (prog === 'ansible') {
    const k = w.findIndex((x) => x === '-a' || x === '--args');
    if (k > 0 && k + 1 < w.length) textoDeArgumento(k + 1, 'ansible');
    return null;
  }
  if (prog === 'parallel') return leerParallel(w, crudas, ctx);
  if (prog === 'script') {
    // `script -c 'cmd' archivo` (Linux) corre su texto; `script [-q] archivo cmd …` (macOS) corre el comando que sigue
    // al archivo, y el archivo es donde guarda la sesión
    const conValorDeScript = new Set(['-F', '-t', '-T', '-I', '-O', '-B', '-m', '-E', '--log-io', '--log-in', '--log-out', '--log-timing', '--echo']);
    let c = -1;
    for (let k = 1; k < w.length && w[k] !== null && /^-./.test(w[k]) && w[k] !== '--'; k++) {
      if (w[k] === '--command' || /^-[A-Za-z]*c$/.test(w[k])) { c = k; break; }
      if (conValorDeScript.has(w[k])) k++;
    }
    if (c > 0 && c + 1 < w.length) { textoDeArgumento(c + 1, 'script'); return null; }
    const archivo = primerArgumento(w, 1, conValorDeScript);
    if (archivo && archivo.arg !== null) escribir(null, 'script', null, est, lugarN(archivo.n));
    if (archivo && archivo.n + 1 < w.length) return clasificar(w.slice(archivo.n + 1), crudas.slice(archivo.n + 1), { ...ctx, via: 'script' });
    return null;
  }
  if (prog === 'find') {
    for (let n = 1; n < w.length; n++) {
      if (!['-exec', '-execdir', '-ok', '-okdir'].includes(w[n])) continue;
      let f = n + 1;
      while (f < w.length && w[f] !== ';' && w[f] !== '+') f++;
      const sub = w.slice(n + 1, f).map((x) => (x === '{}' ? null : x));
      if (sub.length) clasificar(sub, crudas.slice(n + 1, f).map((c) => (c && c.raw === '{}' ? null : c)), { ...ctx, via: 'find -exec', alEntrar: null });
      n = f;
    }
    return null;
  }
  if (prog === 'cd' || prog === 'pushd' || prog === 'popd') {
    // en segundo plano o en una tubería corre en otro shell: no le cambia la carpeta a lo que sigue
    if (ctx.sep === '&' || ctx.sep === '|' || ctx.previo === '|') return null;
    // el que lanza otro programa (`sudo cd x`, `env cd x`, `xargs cd`, `find -exec cd`) corre en otro proceso: la carpeta
    // del shell no cambia (T-1010). `command cd` y `builtin cd` son el del shell
    // (los modificadores de zsh, `noglob`, `nocorrect` y `-`, son lanzadores de la tabla y siguen siendo el shell)
    if (ctx.cdDeOtro || (ctx.viaDelTexto !== undefined && ctx.via !== ctx.viaDelTexto && !MODIFICADORES_DE_ZSH.has(ctx.via))) return null;
    // `pushd -n x` sólo agrega a la pila, no cambia de carpeta
    if (prog === 'pushd' && w.slice(1).some((x) => x === '-n')) return null;
    let destino = w.slice(1).find((x) => x === null || !/^-/.test(x));
    // `pushd` solo intercambia las dos de arriba de la pila, y `pushd +1`, `pushd -2` la rotan: no se sabe cuál queda
    if (prog === 'pushd' && (destino === undefined || (destino !== null && /^[+-]\d+$/.test(destino)))) destino = null;
    // con un CDPATH puesto en el texto, un `cd x` relativo puede ir a otra carpeta (no uno con `/`, `./` o `../`)
    if (est.conCdpath && typeof destino === 'string' && !/^(?:\/|\.\.?(?:\/|$)|~)/.test(destino)) destino = null;
    // la carpeta si el cd sale (y los de antes salieron), adentro de un grupo también
    if (prog === 'popd' || destino === null || w.slice(1).includes('-')) est.carpetaSiSale = null;
    else if (destino === undefined) est.carpetaSiSale = est.home;
    else est.carpetaSiSale = rutaCanonica(destino, est.carpetaSiSale, est.home, est.plataforma);
    let nueva;
    if (ctx.hayGrupo || prog === 'popd' || destino === null || w.slice(1).includes('-')) nueva = null;
    else if (destino === undefined) nueva = est.home;
    else nueva = rutaCanonica(destino, est.carpeta, est.home, est.plataforma);
    // un `cd` puede fallar: con `&&` lo que sigue corre en la nueva; con `||`, lo que sigue corre sólo si falló (en la de
    // antes) y después queda dudosa, salvo que eso sea un `exit` o un `return`; con `;` o al final de un renglón, dudosa.
    // Con `&&`, la nueva vale mientras siga la cadena de `&&`: tras un `;`, un salto, un `||` o un `&`, lo que sigue corre
    // también si el cd falló (`cd x && a; b`), y queda dudosa (lo mira leerSegmentos con `cdEnCadena`)
    if (ctx.previo === '||') est.carpeta = null;                     // `x || cd d && …`: el cd puede no haber corrido
    else if (ctx.sep === '&&' && nueva !== null) { est.carpeta = nueva; est.cdEnCadena = true; }
    else if (ctx.sep === '&&' || nueva === null) est.carpeta = nueva;
    else if (ctx.sep === '||') est.trasCdQuePuedeFallar = { nueva };
    else est.carpeta = null;
    return null;
  }
  // lo que imprime: echo y printf (es texto, no corre), y cat (lo que recibe o los archivos que lee)
  if (prog === 'echo' || prog === 'printf') {
    const texto = loQueImprime(prog, w);
    if (texto !== null) { est.textos.push(texto); return { imprime: { texto, parcial: null } }; }
    // con una palabra que no se sabe (`echo "sqlcmd $X"`), el texto aproximado: esa palabra como está escrita, sin sus
    // comillas. Un freno lo lee para ver lo que sí se sabe; nunca es el texto exacto
    const aprox = loQueImprime(prog, w.map((x, k) => (x !== null ? x : sinComillasDeBorde(crudas[k] ? crudas[k].raw : ''))));
    if (aprox !== null) est.textos.push(aprox);
    // y lo que se sabe con la marca de «no sé» (para quien lo corre por la tubería: `echo "az … $T" | sh`)
    const conMarcas = w.map((x, n) => (n === 0 ? x : parcialDe(n)));
    const parcial = conMarcas.includes(null) ? null : loQueImprime(prog, conMarcas);
    return { imprime: { texto: null, aprox, parcial } };
  }
  if (prog === 'cat') {
    const archivos = w.slice(1).filter((x) => x === null || !/^-./.test(x));
    if (!archivos.length || (archivos.length === 1 && archivos[0] === '-')) return alEntrar ? { imprime: { ...alEntrar, heredoc: false }, pasaLaEntrada: true } : null;
    if (archivos.some((x) => x === null)) return { imprime: { texto: null } };
    return { imprime: { archivos } };
  }
  if (prog === 'tee') {
    const texto = alEntrar && typeof alEntrar.texto === 'string' ? alEntrar.texto : null;
    for (let n = 1; n < w.length; n++) {
      if (w[n] !== null && /^-./.test(w[n])) continue;
      escribir(null, 'tee', texto, est, lugarN(n));
    }
    return alEntrar ? { imprime: { ...alEntrar, heredoc: false }, pasaLaEntrada: true } : null;
  }
  if (prog === 'cp' || prog === 'mv' || prog === 'install' || prog === 'ln') { leerCopia(prog, w, est, crudas); return null; }
  if (prog === 'curl' || prog === 'wget') {
    // `-o x`, `-fsSLo x`, `-ox`, `--output=x` (curl) y lo mismo con `-O` y `--output-document` (wget)
    const corta = prog === 'curl' ? 'o' : 'O';
    const larga = prog === 'curl' ? '--output' : '--output-document';
    // `-o -` es la salida estándar: no escribe ningún archivo
    const salida = (l) => { if (l && l.nombre !== '-') escribir(null, prog, null, est, l); };
    for (let n = 1; n < w.length; n++) {
      const a = w[n];
      if (a === null) { salida(colaDesconocida(n, `${larga}=`)); continue; }
      if (a === larga || new RegExp(`^-[A-Za-z]*${corta}$`).test(a)) { if (n + 1 < w.length) salida(lugarN(n + 1)); n++; continue; }
      if (a.startsWith(`${larga}=`)) salida(lugarCola(n, larga.length + 1));
      else if (a.startsWith(`-${corta}`) && a.length > 2) salida(lugarCola(n, 2));
    }
    return null;
  }
  if (prog === 'dd') {
    for (let n = 1; n < w.length; n++) {
      if (w[n] !== null && w[n].startsWith('of=')) escribir(null, 'dd', null, est, lugarCola(n, 3));
      else if (colaDesconocida(n, 'of=')) escribir(null, 'dd', null, est, colaDesconocida(n, 'of='));
    }
    return null;
  }
  if (prog === 'sed' || prog === 'perl') {
    leerEdicionEnSitio(prog, w, est, crudas);
    if (prog === 'sed') return null;
  }
  // un intérprete: su código en un argumento es texto; si no, corre su archivo, o lo que le llega por la entrada
  if (INTERPRETES.test(prog) || LANZADORES.has(prog) || PAQUETES.has(prog)) return leerInterprete(prog, w, { ...ctx, lugarN });
  if (est.alias && est.alias.has(prog) && hondo < LECTURA_MAX_HONDO) {
    const resto = crudas.slice(1).map((c) => (c ? c.raw : ''));
    leerTexto([est.alias.get(prog), ...resto].join(' '), 'alias', hondo + 1, est);
    return null;
  }
  if (w.some((x, k) => k > 0 && x !== null && /^--command(?:=|$)/.test(x))) est.dudas.push(`un --command de ${prog}: puede correr un comando`);
  // un programa por su ruta corre ese archivo
  if (String(w[0]).includes('/')) correr(null, 'ruta', true, est, lugarN(0));
  return null;
}

/** Una palabra cruda sin las comillas de sus bordes (`"x $Y"` → `x $Y`): para el texto aproximado. */
function sinComillasDeBorde(raw) { return String(raw).replace(/^\$?(["'])([\s\S]*)\1$/, '$2'); }

// ── los lanzadores que corren otro comando (T-998): lo que reconocían los lectores viejos de cada freno ─────────────
// Cada uno dice cómo se llega al comando que lanza. `sub`: los subcomandos que lanzan (`docker run`, `kubectl exec`); sin
// uno de ellos, el programa no lanza nada. `valor`: sus opciones con el valor aparte. `saltar`: cuántas palabras sueltas
// van antes del comando (la imagen, el contenedor, el grupo). `texto`: las opciones cuyo valor es texto de shell.
// `palabras`: las opciones detrás de las cuales van las palabras del comando. `noCorre`: las opciones con las que no lanza
// nada. `restoComoTexto`: lo que sigue es texto que corre un shell (`wsl cmd`, `sg grupo cmd`, `pdsh -w h cmd`).
// `asignaciones`: acepta `A=1` antes del comando. `soloTrasGuiones`: el comando va sólo detrás de `--` (sin `--`, duda).
// `barra`: sus opciones empiezan con `/` (Windows). `saltarSi`: palabras sueltas que también son suyas (`\\host`).
const OPCIONES_DE_CONTENEDOR = ['-e', '--env', '-v', '--volume', '-p', '--publish', '--name', '-w', '-u', '--user',
  '--network', '--net', '-m', '--memory', '--env-file', '--mount', '-l', '--label', '--platform', '-h',
  '--hostname', '--add-host', '--restart', '--pull', '--cap-add', '--cap-drop', '--device', '--gpus',
  '--log-driver', '--log-opt', '--security-opt', '--group-add',
  '--stop-signal', '--health-cmd', '-c', '--detach-keys', '-f', '--file', '--project-name', '--profile', '--index',
  '--workdir', '--entrypoint'];
// las opciones con valor que van antes del subcomando (`docker -H x run`, `docker compose -f a.yml exec`)
const GLOBAL_DE_CONTENEDOR = ['-H', '--host', '--context', '-c', '--config', '-l', '--log-level', '-f', '--file', '-p', '--project-name', '--profile', '--env-file', '--project-directory'];
// las opciones largas sin valor más comunes de los lanzadores (`docker run --rm`): con las demás que la tabla no conoce, duda
const OPCIONES_SIN_VALOR = new Set(['--rm', '--init', '--interactive', '--detach', '--host', '--help', '--quiet', '--verbose', '--yes',
  '--run', '--log', '--no-cache', '--kill-cache', '--no-masking', '--mouse', '--privileged', '--no-deps', '--service-ports']);
const LANZADORES_DE_COMANDO = new Map(Object.entries({
  noglob: {}, nocorrect: {}, '-': {}, gtime: { valor: ['-f', '-o', '--format', '--output'] },
  chrt: { valor: ['-T', '-P', '-D'], saltar: 1, noCorre: ['-p'] },
  taskset: { saltar: 1, noCorre: ['-p'] },
  nsenter: { valor: ['-t', '--target', '-S', '--setuid', '-G'] },
  firejail: {}, 'flatpak-spawn': {},
  corepack: { noSub: ['enable', 'disable', 'prepare', 'install', 'pack', 'use', 'up', 'hydrate', 'cache'] },
  sg: { saltar: 1, restoComoTexto: true, sacar: ['-c'], soloOpciones: ['-', '-c'], noSub: ['run', 'scan', 'new', 'test', 'lsp', 'completions', 'help'] },
  wsl: { valor: ['-d', '--distribution', '-u', '--user', '--cd', '--shell-type'], palabras: ['-e', '--exec'], restoComoTexto: true },
  'cross-env': { asignaciones: true }, 'cross-env-shell': { asignaciones: true, restoComoTexto: true },
  dotenv: { valor: ['-e', '-c', '-v', '-p', '-f', '--file'], noSub: ['list', 'get', 'set', 'unset'], sacar: ['run'] }, 'env-cmd': { valor: ['-f', '--file', '-e', '--environments', '-r', '--rc-file'] },
  direnv: { sub: [['exec']], saltar: 1 }, volta: { sub: [['run']], valor: ['--node', '--npm', '--yarn', '--env'] },
  fnm: { sub: [['exec']] }, mise: { sub: [['exec'], ['x']], soloTrasGuiones: true },
  rtx: { sub: [['exec'], ['x']], soloTrasGuiones: true }, asdf: { sub: [['exec']] },
  'nix-shell': { texto: ['--run', '--command'], buscarTexto: true }, nix: { sub: [['develop'], ['shell']], palabras: ['-c', '--command'], soloTrasPalabras: true, saltar: 99 },
  devbox: { sub: [['run']] }, uvx: { valor: ['--from', '--with', '-p', '--python'] }, pipx: { sub: [['run']], valor: ['--spec', '--python'] },
  pdm: { sub: [['run']] }, hatch: { sub: [['run']] }, rye: { sub: [['run']] },
  conda: { sub: [['run']], valor: ['-n', '--name', '-p', '--prefix', '--cwd'] }, mamba: { sub: [['run']], valor: ['-n', '--name', '-p', '--prefix', '--cwd'] },
  micromamba: { sub: [['run']], valor: ['-n', '--name', '-p', '--prefix', '--cwd'] },
  kubectl: { sub: [['exec']], global: ['-n', '--namespace', '--context', '-s', '--server', '--cluster', '--user', '--token', '-l', '--as'], valor: ['-c', '--container', '-n', '--namespace', '--context', '-f', '--filename'], saltar: 1 },
  oc: { sub: [['exec'], ['rsh']], global: ['-n', '--namespace', '--context', '-s', '--server', '--cluster', '--user', '--token', '-l', '--as'], valor: ['-c', '--container', '-n', '--namespace', '--context'], saltar: 1 },
  lxc: { sub: [['exec']], valor: ['--env', '--cwd', '--user', '--group', '--mode'], saltar: 1 },
  incus: { sub: [['exec']], valor: ['--env', '--cwd', '--user', '--group', '--mode'], saltar: 1 },
  docker: { sub: [['run'], ['container', 'run'], ['container', 'exec'], ['compose', 'exec'], ['compose', 'run']], global: GLOBAL_DE_CONTENEDOR, valor: OPCIONES_DE_CONTENEDOR, saltar: 1, trasLaImagen: true },
  podman: { sub: [['run'], ['container', 'run'], ['container', 'exec'], ['compose', 'exec'], ['compose', 'run']], global: GLOBAL_DE_CONTENEDOR, valor: OPCIONES_DE_CONTENEDOR, saltar: 1, trasLaImagen: true },
  nerdctl: { sub: [['run'], ['exec'], ['container', 'run'], ['container', 'exec'], ['compose', 'exec'], ['compose', 'run']], global: GLOBAL_DE_CONTENEDOR, valor: OPCIONES_DE_CONTENEDOR, saltar: 1, trasLaImagen: true },
  distrobox: { sub: [['enter']], valor: ['-n', '--name'], soloTrasGuiones: true },
  toolbox: { sub: [['run']], valor: ['-c', '--container', '-d', '-r', '--release'] },
  psexec: { valor: ['-u', '-p', '-w', '-n', '-a', '-r', '-h'], saltarSi: /^\\\\/ }, paexec: { valor: ['-u', '-p', '-w', '-n', '-a', '-r'], saltarSi: /^\\\\/ },
  runas: { barra: true, restoComoTexto: true },
  pdsh: { valor: ['-w', '-x', '-l', '-R', '-f', '-t', '-u', '-g'], restoComoTexto: true },
  pssh: { valor: ['-h', '-H', '-l', '-p', '-o', '-e', '-t', '-O', '-x'], restoComoTexto: true },
  'parallel-ssh': { valor: ['-h', '-H', '-l', '-p', '-o', '-e', '-t', '-O', '-x'], restoComoTexto: true },
  screen: { valor: ['-S', '-c', '-T', '-e', '-p', '-h', '-X'], letrasConValor: 'ScTephX', noCorre: ['-r', '-R', '-x', '-ls', '-list', '-wipe', '-X', '-Q'] },
  vagrant: { sub: [['ssh']], texto: ['-c', '--command'], noCorreSinTexto: true, buscarTexto: true },
  // (T-1010) los que cambian de usuario (`gosu postgres psql`), los de la terminal (`winpty psql`, `rlwrap psql`), las
  // herramientas de Xcode (`xcrun git …`), los secretos de 1Password (`op run -- git …`) y compose con guion
  gosu: { saltar: 1 }, 'su-exec': { saltar: 1 }, winpty: {},
  // (de rlwrap y xcrun, las opciones largas más comunes; con las demás, la duda de siempre)
  rlwrap: { valor: ['-b', '-C', '-D', '-e', '-f', '-g', '-H', '-l', '-M', '-O', '-P', '-q', '-s', '-S', '-t', '-w', '-z',
    '--break-chars', '--command-name', '--file', '--history-filename', '--filter'] },
  xcrun: { valor: ['-sdk'], noCorre: ['-f', '--find', '-h', '--help', '--version'] },
  op: { sub: [['run']], global: ['--account', '--config', '--cache', '--encoding', '--format', '--session'], valor: ['--env-file'], soloTrasGuiones: true },
  'docker-compose': { sub: [['exec'], ['run']], global: GLOBAL_DE_CONTENEDOR, valor: OPCIONES_DE_CONTENEDOR, saltar: 1, trasLaImagen: true },
  'podman-compose': { sub: [['exec'], ['run']], global: GLOBAL_DE_CONTENEDOR, valor: OPCIONES_DE_CONTENEDOR, saltar: 1, trasLaImagen: true },
}));

/** Dónde está el subcomando `sub` de docker o podman, salteando sus opciones de adelante (`docker -H x exec`), o -1. */
function subcomandoDeContenedor(w, sub) {
  const conValor = new Set(GLOBAL_DE_CONTENEDOR);
  for (let j = 1; j < w.length; j++) {
    const x = w[j];
    if (x === null) return -1;
    if (x === sub) return j;
    if (!/^-/.test(x)) return -1;
    if (conValor.has(x)) j++;
  }
  return -1;
}

/**
 * Un lanzador de la tabla: lee el comando que lanza (con la vía del lanzador). undefined: este uso no lanza nada (el
 * programa sigue como cualquier otro); null: ya está leído.
 */
function leerLanzador(prog, w, crudas, ctx, ayuda) {
  const spec = LANZADORES_DE_COMANDO.get(prog);
  const { est } = ctx;
  let n = 1;
  if (spec.sub) {
    // cada palabra del subcomando, salteando las opciones de adelante (y su valor, si lo lleva)
    const conValor = new Set([...(spec.global || []), ...(spec.valor || [])]);
    const tras = (seq) => {
      let j = 1;
      for (const x of seq) {
        while (j < w.length && w[j] !== null && /^-/.test(w[j]) && w[j] !== x) j += conValor.has(w[j]) ? 2 : 1;
        if (w[j] !== x) return -1;
        j++;
      }
      return j;
    };
    const fin = spec.sub.map(tras).find((j) => j > 0);
    if (fin === undefined) return undefined;
    n = fin;
  } else if (spec.noSub || spec.soloOpciones) {
    // `corepack enable`, `dotenv list`: un subcomando propio no lanza nada; `sg -p …` (ast-grep) no es el `sg` de grupos
    const primera = w.slice(1).find((x) => x === null || !/^-/.test(x));
    if (spec.noSub && spec.noSub.includes(primera)) return undefined;
    if (spec.soloOpciones && w.slice(1).some((x, k) => x !== null && /^-/.test(x) && !spec.soloOpciones.includes(x) && k < w.indexOf(primera))) return undefined;
  }
  if (spec.buscarTexto) {
    const k = w.findIndex((x, j) => j >= n && x !== null && spec.texto.includes(x));
    if (k > 0 && k + 1 < w.length) ayuda.textoDeArgumento(k + 1, prog);
    else if (k < 0) {
      const igual = w.find((x, j) => j >= n && x !== null && spec.texto.some((t) => x.startsWith(`${t}=`)));
      if (igual) ayuda.sigue(igual.slice(igual.indexOf('=') + 1), prog);
    }
    return null;
  }
  let saltados = 0;
  let tras = false;                                                   // pasó un `--`
  let porPalabras = false;
  let entrada;                                                        // el `--entrypoint` de un contenedor (T-1010)
  for (; n < w.length; n++) {
    const a = w[n];
    if (a === '--') { n++; tras = true; break; }
    if (a === '--entrypoint' && spec.valor && spec.valor.includes(a)) entrada = n + 1 < w.length ? w[n + 1] : undefined;
    else if (typeof a === 'string' && a.startsWith('--entrypoint=') && spec.valor && spec.valor.includes('--entrypoint')) entrada = a.slice('--entrypoint='.length);
    if (a === null) { est.dudas.push(`una palabra de ${prog} que no se sabe (${crudas[n] ? crudas[n].raw : '?'})`); break; }
    const igual = a.indexOf('=');
    const nombre = /^--/.test(a) && igual > 0 ? a.slice(0, igual) : a;
    if (spec.texto && spec.texto.includes(nombre)) {
      if (nombre !== a) ayuda.sigue(a.slice(igual + 1), prog);
      else if (n + 1 < w.length) ayuda.textoDeArgumento(n + 1, prog);
      return null;
    }
    if (spec.palabras && spec.palabras.includes(a)) { n++; porPalabras = true; break; }
    if (spec.noCorre && spec.noCorre.includes(a)) return null;
    if (prog === 'screen' && (a === '-d' || a === '-D') && !w.some((x) => x !== null && /^-[A-Za-z]*m/.test(x))) return null;
    if (spec.letrasConValor && /^-[A-Za-z]{2,}$/.test(a) && spec.letrasConValor.includes(a[a.length - 1])) { n++; continue; }
    if (spec.sacar && spec.sacar.includes(a)) continue;
    if (spec.asignaciones && /^[A-Za-z_]\w*=/.test(a)) continue;
    if (/^-./.test(a) || (spec.barra && /^\/./.test(a)) || (spec.saltarSi && spec.saltarSi.test(a))) {
      if (spec.valor && spec.valor.includes(a)) n++;
      // una opción larga que la tabla no conoce puede llevar su valor aparte: lo que sigue puede no ser el comando
      else if (/^--[^=]+$/.test(a) && !OPCIONES_SIN_VALOR.has(a)) est.dudas.push(`una opción de ${prog} que no se conoce (${a}): no se sabe si lleva valor`);
      continue;
    }
    if (saltados < (spec.saltar || 0)) {
      saltados++;
      // en un contenedor, lo que sigue a la imagen (o al contenedor, o al servicio) es el comando con sus palabras, aunque
      // empiecen con `-` (`docker run --entrypoint psql img -c …`, T-1010)
      if (spec.trasLaImagen && saltados === spec.saltar) { n++; break; }
      continue;
    }
    break;
  }
  if (spec.noCorreSinTexto) return null;
  if (spec.soloTrasPalabras && !porPalabras) return null;
  if (spec.soloTrasGuiones && !tras) {
    if (n < w.length) est.dudas.push(`el comando que corre ${prog} no se pudo separar de sus opciones`);
    return null;
  }
  // con `--entrypoint psql`, el contenedor corre ese programa con lo que sigue a la imagen como sus argumentos
  if (entrada === null) est.dudas.push(`el programa del --entrypoint de ${prog} no se sabe`);
  if (typeof entrada === 'string' && entrada !== '') {
    return clasificar([entrada, ...w.slice(n)], [{ raw: entrada, patron: entrada }, ...crudas.slice(n)], { ...ctx, via: prog });
  }
  const resto = w.slice(n);
  if (!resto.length) return null;
  if (spec.restoComoTexto && !porPalabras) {
    if (resto.some((x) => x === null)) {
      est.dudas.push(`el texto que corre ${prog} no se sabe`);
      const parcial = resto.map((x, k) => ayuda.parcialDe(n + k));
      if (!parcial.includes(null)) ayuda.sigue(parcial.join(' '), prog);
    } else ayuda.sigue(resto.join(' '), prog);
    return null;
  }
  // (detrás de otro lanzador que no es el shell, un modificador de zsh tampoco lo es: `find -exec noglob cd x`)
  const deOtro = ctx.cdDeOtro || (ctx.viaDelTexto !== undefined && ctx.via !== ctx.viaDelTexto && !MODIFICADORES_DE_ZSH.has(ctx.via));
  return clasificar(resto, crudas.slice(n), { ...ctx, via: prog, ...(deOtro ? { cdDeOtro: true } : {}) });
}

// las claves de configuración de git cuyo valor es un comando (un alias con `!` también)
const CONFIG_DE_GIT_QUE_CORRE = /^(?:core\.(?:pager|editor|sshcommand|fsmonitor|askpass)|sequence\.editor|diff\.external|gpg\.program|credential\.helper|pager\.[\w.-]+)$/i;

/** git: lo que corre por su configuración (`-c alias.x=!cmd`, `-c core.pager=cmd`) y por sus subcomandos que lanzan. */
function leerGit(w, crudas, ctx, ayuda) {
  const { est } = ctx;
  let n = 1;
  let alias = null;
  for (; n < w.length; n++) {
    const a = w[n];
    if (a === null) { if (crudas[n] && /^-/.test(String(crudas[n].raw))) continue; return; }
    if (a === '-c' && n + 1 < w.length) {
      const v = w[n + 1];
      n++;
      if (v === null) { est.dudas.push('una configuración de git que no se sabe'); continue; }
      const igual = v.indexOf('=');
      if (igual < 0) continue;
      const clave = v.slice(0, igual);
      const valor = v.slice(igual + 1);
      if (/^alias\./i.test(clave) && valor.startsWith('!')) ayuda.sigue(valor.slice(1), 'git alias');
      else if (/^alias\./i.test(clave)) (alias || (alias = new Map())).set(clave.slice(6).toLowerCase(), valor);
      else if (/^(?:true|false|yes|no|on|off|1|0)?$/i.test(valor.trim())) continue;
      else if (/^credential\./i.test(clave)) { if (valor.startsWith('!')) ayuda.sigue(valor.slice(1), 'git config'); else if (valor.includes('/')) ayuda.sigue(valor, 'git config'); }
      else if (CONFIG_DE_GIT_QUE_CORRE.test(clave)) ayuda.sigue(valor.startsWith('!') ? valor.slice(1) : valor, 'git config');
      continue;
    }
    if (['-C', '--git-dir', '--work-tree', '--namespace', '--exec-path', '--super-prefix', '--config-env'].includes(a)) { n++; continue; }
    if (/^-/.test(a)) continue;
    break;
  }
  const sub = w[n];
  // `git -c alias.p=push p origin main`: corre `git push origin main`
  if (alias && typeof sub === 'string' && alias.has(sub.toLowerCase())) {
    const partes = tokens(alias.get(sub.toLowerCase()));
    if (partes.length) {
      clasificar(['git', ...partes, ...w.slice(n + 1)], [{ raw: 'git', patron: 'git' }, ...partes.map((x) => ({ raw: x, patron: x })), ...crudas.slice(n + 1)], { ...ctx, via: 'git alias', alEntrar: null });
      return;
    }
  }
  const resto = w.slice(n + 1);
  const desde = n + 1;
  if (sub === 'rebase') {
    for (let k = 0; k < resto.length; k++) {
      const a = resto[k];
      if (a === '-x' || a === '--exec') { if (k + 1 < resto.length) ayuda.textoDeArgumento(desde + k + 1, 'git rebase --exec'); k++; } else if (a && a.startsWith('--exec=')) ayuda.sigue(a.slice(7), 'git rebase --exec');
    }
  } else if (sub === 'bisect' && resto[0] === 'run' && resto.length > 1) {
    clasificar(resto.slice(1), crudas.slice(desde + 1), { ...ctx, via: 'git bisect run', alEntrar: null });
  } else if (sub === 'submodule' && resto.includes('foreach')) {
    let k = resto.indexOf('foreach') + 1;
    while (k < resto.length && resto[k] !== null && /^-/.test(resto[k])) k++;
    const texto = resto.slice(k);
    if (texto.some((x) => x === null)) est.dudas.push('el texto que corre git submodule foreach no se sabe');
    else if (texto.length) ayuda.sigue(texto.join(' '), 'git submodule foreach');
  } else if (sub === 'grep') {
    for (let k = 0; k < resto.length; k++) {
      const a = resto[k];
      if (a === null) continue;
      const m = /^(?:-O|--open-files-in-pager=?)([\s\S]*)$/.exec(a);
      if (m && m[1]) ayuda.sigue(m[1], 'git grep -O');
    }
  }
}

/** El código de un intérprete que llama a un shell: no se sabe qué corre. */
const CODIGO_QUE_CORRE_SHELL = /\b(?:os\.system|os\.popen|os\.exec\w*|subprocess|commands\.getoutput|pty\.spawn|execSync|execFileSync|spawnSync|child_process|Bun\.spawn|Deno\.(?:run|Command)|IO\.popen|Kernel\.(?:system|exec)|Open3|shell_exec|passthru|proc_open|popen|Process\.Start|Runtime\.getRuntime|ProcessBuilder)\b|(?<![.\w$])(?:system|exec|spawn)\s*[("'`]|\bqx\s*[{(\/'"[]/;
const CODIGO_QUE_CORRE_SHELL_CON_COMILLA_INVERTIDA = /^(?:perl|ruby|php)$/;
const AWK_QUE_CORRE_SHELL = /\bsystem\s*\(|\|\s*getline|\bprintf?\b[^;}]*\|\s*\u0002/;

/** El código sin sus `s/…/…/`, `tr/…/…/`, `y/…/…/`, `m/…/` y `qr/…/`: lo de adentro es un patrón, no código. */
function sinPatrones(codigo) {
  return codigo
    .replace(/(?<![\w$])(?:s|tr|y)([^\w\s])(?:\\.|(?!\1)[^\\])*\1(?:\\.|(?!\1)[^\\])*\1[a-z]*/g, ' ')
    .replace(/(?<![\w$])(?:m|qr)([^\w\s])(?:\\.|(?!\1)[^\\])*\1[a-z]*/g, ' ');
}

/** Si el código de un intérprete puede correr un shell, lo dice. */
function dudaDeCodigo(nombre, codigo, est) {
  if (typeof codigo !== 'string') return;
  if (nombre === 'expect') { est.dudas.push('expect corre su propio guion (spawn, send): no se sabe qué comandos'); return; }
  const awk = /^(?:awk|gawk|mawk|nawk)$/.test(nombre);
  const sinTextosDeAwk = awk ? codigo.replace(/"(?:[^"\\]|\\.)*"/g, '\u0002') : codigo;   // cada texto, una marca
  if ((awk && AWK_QUE_CORRE_SHELL.test(sinTextosDeAwk)) || (!awk && (CODIGO_QUE_CORRE_SHELL.test(codigo)
    || (CODIGO_QUE_CORRE_SHELL_CON_COMILLA_INVERTIDA.test(nombre) && /`[^`]+`/.test(sinPatrones(codigo)))))) {
    est.dudas.push(`el código de ${nombre} puede correr comandos de shell`);
  }
}

/** Un `-EncodedCommand` de PowerShell: base64 de UTF-16LE. null si no se puede leer. */
function powerShellCodificado(b64) {
  if (typeof b64 !== 'string' || !/^[A-Za-z0-9+/=\s]+$/.test(b64)) return null;
  try {
    const t = Buffer.from(b64.replace(/\s+/g, ''), 'base64').toString('utf16le');
    return t && !/[\u0000-\u0008\u000e-\u001f]/.test(t) ? t : null;
  } catch { return null; }
}

/** Lo que imprime una sustitución `<(echo …)` o `=(printf …)`, si es un echo o un printf que se sabe. null si no. */
function loQueImprimeUnaSustitucion(raw, est) {
  const s = String(raw);
  if (!/^[<=]\(/.test(s) || cierreDe(s, 1) !== s.length - 1) return null;
  const segs = lex(s.slice(2, -1));
  if (segs.length !== 1) return null;
  const p = parseSimpleCommand(segs[0].texto);
  if (!p.words.length || p.redirections.length) return null;
  const w = p.words.map((x) => { const r = palabraDelShell(x, est); return r.conocida && r.textos.length === 1 ? r.textos[0] : null; });
  const prog = w[0] === null ? null : nombreDePrograma(w[0]);
  if (prog !== 'echo' && prog !== 'printf') return null;
  return loQueImprime(prog, w);
}

/** El texto que imprime un echo o un printf, si se sabe. */
function loQueImprime(prog, w) {
  const args = w.slice(1);
  if (args.some((x) => x === null)) return null;
  if (prog === 'echo') {
    let i = 0;
    let escapes = false;
    while (i < args.length && /^-[neE]+$/.test(args[i])) { if (args[i].includes('e')) escapes = true; i++; }
    const texto = args.slice(i).join(' ');
    return escapes ? decodePrintfEscapes(texto) : texto;
  }
  let i = 0;
  if (args[0] === '-v') return '';                                   // `printf -v var …` guarda en una variable
  if (args[0] === '--') i = 1;
  const formato = args[i];
  if (formato === undefined) return '';
  const resto = args.slice(i + 1);
  let k = 0;
  const unaVez = () => decodePrintfEscapes(formato)
    .replace(/%%|%[-+ #0]*\d*(?:\.\d+)?[a-zA-Z]/g, (m) => {
      if (m === '%%') return '%';
      const arg = k < resto.length ? resto[k++] : '';
      return m.endsWith('b') ? decodePrintfEscapes(arg) : arg;               // `%b` interpreta los escapes de su argumento
    });
  let texto = unaVez();
  // printf repite el formato mientras queden argumentos
  for (let vueltas = 0; k < resto.length && vueltas < 64 && /%[-+ #0]*\d*(?:\.\d+)?[a-zA-Z]/.test(formato); vueltas++) texto += unaVez();
  return texto;
}

/** `cp`, `mv`, `install`, `ln`: de dónde a dónde. Un destino que termina en `/`, con varios orígenes o `-t`, es carpeta. */
function leerCopia(prog, w, est, crudas) {
  const conValor = prog === 'install' ? new Set(['-m', '-o', '-g', '--mode', '--owner', '--group']) : new Set(['-S', '--suffix']);
  const args = [];
  const crudosDe = [];                                                // cada argumento como está escrito
  let carpetaDestino = null;
  let carpetaCruda = null;
  let conCarpeta = false;                                             // con `-t`, aunque la carpeta no se sepa
  const fin = w.indexOf('--', 1);                                     // después de `--`, todo es un archivo (`mv -- -a b`)
  for (let n = 1; n < w.length; n++) {
    const a = w[n];
    if (n === fin) continue;
    if (fin > 0 && n > fin) { args.push(a); crudosDe.push(crudaDe(crudas, n)); continue; }
    if (a !== null && (a === '-t' || a === '--target-directory')) { conCarpeta = true; carpetaDestino = w[n + 1] === undefined ? null : w[n + 1]; carpetaCruda = crudaDe(crudas, n + 1); n++; continue; }
    // `-t` junto a otras opciones cortas: `-rt carpeta`, o con la carpeta pegada (`-rt/x`, `-t/x`)
    const conT = a !== null && /^-([A-Za-z]*?)t([\s\S]*)$/.exec(a);
    if (conT && !a.startsWith('--') && ![...conT[1]].some((l) => conValor.has(`-${l}`))) {
      conCarpeta = true;
      if (conT[2] !== '') {
        carpetaDestino = conT[2];
        const c = crudaDe(crudas, n);
        carpetaCruda = c !== null && c.startsWith(`-${conT[1]}t`) ? c.slice(conT[1].length + 2) : null;
      } else { carpetaDestino = w[n + 1] === undefined ? null : w[n + 1]; carpetaCruda = crudaDe(crudas, n + 1); n++; }
      continue;
    }
    if (a !== null && /^--target-directory=/.test(a)) {
      conCarpeta = true;
      carpetaDestino = a.slice(a.indexOf('=') + 1);
      const c = crudaDe(crudas, n);
      carpetaCruda = c !== null && c.startsWith('--target-directory=') ? c.slice(c.indexOf('=') + 1) : null;
      continue;
    }
    if (a !== null && conValor.has(a)) { n++; continue; }
    if (a !== null && /^-./.test(a)) continue;
    args.push(a);
    crudosDe.push(crudaDe(crudas, n));
  }
  if (prog === 'install' && (fin > 0 ? w.slice(0, fin) : w).includes('-d')) return null;
  let desde;
  let hasta;
  let esCarpeta;
  let hastaCrudo;
  if (conCarpeta) {
    desde = args; hasta = carpetaDestino; esCarpeta = true; hastaCrudo = carpetaCruda;
  } else {
    if (args.length < 2) return null;
    desde = args.slice(0, -1); hasta = args[args.length - 1]; hastaCrudo = crudosDe[args.length - 1];
    esCarpeta = desde.length > 1 || (hasta !== null && /\/$/.test(hasta)) ? true : null;   // null: no se sabe
  }
  est.copias.push({
    desde: desde.map((d, k) => lugarDe(d, est, crudosDe[k])), hasta: lugarDe(hasta, est, hastaCrudo), esCarpeta, como: prog, paso: est.paso++,
    ...(conCarpeta ? { conT: true } : {}), ...adentroDe(est),
  });
  return null;
}

/** `sed -i` y `perl -i`: los archivos que editan en el lugar (el guion o el código es texto). */
function leerEdicionEnSitio(prog, w, est, crudas) {
  let enSitio = false;
  let guion = false;                                                  // ya se dio el guion con -e / -f
  const archivos = [];                                                // el lugar de cada uno entre las palabras
  // con un `-e` o un `-f` en cualquier lugar (`sed -i f -ne p`), el guion es ése: las palabras sueltas son archivos
  if (prog === 'sed' && w.some((a, n) => n > 0 && a !== null && (/^--(?:expression|file)(?:=|$)/.test(a) || /^-[A-Za-z]*[ef]/.test(a)))) guion = true;
  for (let n = 1; n < w.length; n++) {
    const a = w[n];
    // una palabra que no se sabe ocupa su lugar: si todavía falta el guion, es el guion (`sed -i "s#a#$X#" f`)
    if (a === null) { if (guion) archivos.push(n); else guion = true; continue; }
    if (a === '--') { for (let k = n + 1 + (guion ? 0 : 1); k < w.length; k++) archivos.push(k); break; }
    if (prog === 'sed') {
      if (a === '-i' || a === '--in-place') {
        enSitio = true;
        // el sufijo de BSD va aparte: `sed -i '' …`, `sed -i .bak …`
        if (w[n + 1] === '' || (w[n + 1] && /^\.[\w.-]*$/.test(w[n + 1]))) n++;
        continue;
      }
      if (/^-i./.test(a) || /^--in-place=/.test(a)) { enSitio = true; continue; }
      if (a === '-e' || a === '-f' || a === '--expression' || a === '--file') { guion = true; n++; continue; }
      if (/^--(?:expression|file)=/.test(a)) { guion = true; continue; }
      if (/^-[A-Za-z]+$/.test(a)) { if (a.includes('i')) enSitio = true; if (/[ef]$/.test(a)) { guion = true; n++; } continue; }
      // el guion pegado: `-es/a/b/`, `-ne p` ya está arriba
      if (/^-[A-Za-z]*[ef]./.test(a)) { if (/^-[A-Za-z]*i/.test(a)) enSitio = true; guion = true; continue; }
      if (/^-/.test(a)) continue;
    } else {
      // (con el separador de registro en el mismo grupo: `-0pi`, `-0777pi`)
      if (/^-[A-Za-z0-9]*i/.test(a)) enSitio = true;
      if (/^-[A-Za-z0-9]*[eE]$/.test(a)) { guion = true; n++; continue; }
      if (/^-/.test(a)) continue;
    }
    if (!guion) { guion = true; continue; }                          // la primera palabra suelta es el guion
    archivos.push(n);
  }
  if (!enSitio) return;
  for (const n of archivos) escribir(null, `${prog} -i`, null, est, lugarDe(w[n], est, crudaDe(crudas, n)));
}

/** Un intérprete o un lanzador: el archivo que corre, o el código que recibe (texto). */
/** `-x` es el parámetro `nombre` de PowerShell escrito por su comienzo (`-enc` es `-EncodedCommand`), con al menos `min` letras. */
function parametroDePowerShell(x, nombre, min) {
  const m = /^-([A-Za-z]+)$/.exec(String(x));
  return !!m && m[1].length >= min && nombre.startsWith(m[1].toLowerCase());
}

function leerInterprete(prog, w, ctx) {
  const { est, alEntrar } = ctx;
  let i = 1;
  let t = w;
  let conValor = OPCIONES_CON_VALOR_DE_INTERPRETE;
  // `ruby -I lib x.rb`, `perl -I lib x.pl`: el `-I` de ellos lleva la carpeta aparte (el de python no lleva valor)
  if (/^(?:ruby|perl)$/.test(prog)) conValor = new Set([...conValor, '-I']);
  if (LANZADORES.has(prog) && t.includes('run')) {
    i = t.indexOf('run') + 1;
    conValor = OPCIONES_CON_VALOR_DE_LANZADOR;
  } else if (prog === 'deno' && t[1] === 'eval') {
    const codigo = primerArgumento(t, 2, conValor);
    if (codigo && codigo.arg !== null) { est.textos.push(codigo.arg); dudaDeCodigo('deno', codigo.arg, est); }
    return null;
  } else if (LANZADORES.has(prog) && prog !== 'bun') {
    return null;                                                    // `uv pip …`, `deno fmt`: no corre un guion
  } else if (PAQUETES.has(prog)) {
    conValor = OPCIONES_CON_VALOR_DE_LANZADOR;
    const h = primerArgumento(t, 1, conValor);
    if (!h || h.arg === null || !INTERPRETES.test(nombreDePrograma(h.arg))) return null;
    i = h.n + 1;
  }
  // salteando el nombre del intérprete detrás de un lanzador (`uv run python x.py`)
  for (;;) {
    const a = primerArgumento(t, i, conValor);
    if (!a) break;
    if (a.arg !== null && i > 1 && INTERPRETES.test(nombreDePrograma(a.arg))) { i = a.n + 1; continue; }
    break;
  }
  const nombre = nombreDePrograma(t[i - 1] || prog);
  const opciones = t.slice(i);
  // el archivo de pwsh va detrás de -File
  if (/^(?:pwsh|powershell)$/.test(nombre) || /^(?:pwsh|powershell)$/.test(prog)) {
    const k = t.findIndex((x) => x !== null && parametroDePowerShell(x, 'file', 1));
    const deLaEntrada = (como) => {
      if (alEntrar && typeof alEntrar.texto === 'string') { est.yaCorrio.add(alEntrar.texto); enOtroShell(est, () => leerTexto(comandosDePowerShell(alEntrar.texto), como, ctx.hondo + 1, est)); return { corrioLaEntrada: true }; }
      if (alEntrar) { est.dudas.push('lo que le llega a pwsh por la entrada no se sabe'); return { corrioLaEntrada: true }; }
      return null;
    };
    if (k > 0 && t[k + 1] === '-') return deLaEntrada('entrada');
    if (k > 0 && k + 1 < t.length) { correr(null, 'interprete', false, est, ctx.lugarN(k + 1)); return null; }
    const c = t.findIndex((x) => x !== null && (parametroDePowerShell(x, 'command', 1) || parametroDePowerShell(x, 'encodedcommand', 1) || /^-ec$/i.test(x)));
    // `pwsh -Command 'git push'`: PowerShell corre el texto; sus comandos comunes se leen como los de un shell
    if (c > 0) {
      if (t[c + 1] === null) est.dudas.push('el texto que corre pwsh no se sabe');
      else if (t[c + 1] === '-' && parametroDePowerShell(t[c], 'command', 1)) return deLaEntrada('entrada');
      else if (t[c + 1] !== undefined && parametroDePowerShell(t[c], 'command', 1)) enOtroShell(est, () => leerTexto(comandosDePowerShell(t[c + 1]), 'pwsh', ctx.hondo + 1, est));
      else if (t[c + 1] !== undefined) {
        const decodificado = powerShellCodificado(t[c + 1]);
        if (decodificado !== null) enOtroShell(est, () => leerTexto(comandosDePowerShell(decodificado), 'pwsh', ctx.hondo + 1, est));
        else { est.textos.push(t[c + 1]); est.dudas.push('el texto codificado que corre pwsh no se pudo leer'); }
      }
      return null;
    }
    // sin -Command ni -File, PowerShell lee sus comandos de la entrada
    if (!t.slice(1).some((x) => x !== null && !/^-/.test(x))) { const r = deLaEntrada('entrada'); if (r) return r; }
  }
  // el código va en una opción ANTES del archivo: lo que sigue al archivo son sus argumentos (`node x.js -e algo`)
  const primero = primerArgumento(t, i, conValor);
  const hasta = primero ? primero.n - i : opciones.length;
  const codigo = opciones.slice(0, hasta).findIndex((x) => x !== null && (CODIGO_EN_ARGUMENTO.test(x)
    || (nombre === 'php' && x === '-r') || ((nombre === 'node' || nombre === 'bun') && x === '-p')));
  if (codigo >= 0 && !(nombre === 'node' && opciones[codigo] === '-c')) {
    const c = opciones[codigo + 1];
    if (c !== null && c !== undefined) { est.textos.push(c); dudaDeCodigo(nombre, c, est); }
    return null;
  }
  // `bash -n`, `node --check` sólo revisan la sintaxis
  if ((nombre === 'node' || nombre === 'bun') && opciones.slice(0, hasta).some((x) => x === '--check' || x === '-c')) return null;
  if (/^(?:awk|gawk|mawk|nawk)$/.test(nombre)) {
    const f = opciones.findIndex((x) => x === '-f');
    if (f >= 0 && f + 1 < opciones.length) correr(null, 'interprete', false, est, ctx.lugarN(i + f + 1));
    else { const p = primerArgumento(opciones, 0, new Set(['-F', '-v'])); if (p && p.arg !== null) { est.textos.push(p.arg); dudaDeCodigo(nombre, p.arg, est); } }
    return null;
  }
  const a = primero;
  if (a && a.arg !== '-' && a.arg !== '/dev/stdin') {
    correr(null, 'interprete', false, est, ctx.lugarN(a.n));
    est.interpreteDe.set(est.corridos[est.corridos.length - 1], nombre);
    // quién lo corre, a la vista de quien lee lo escrito y corrido: el freno de producción lee distinto el código de
    // python o node que un guion de PowerShell con la misma extensión
    est.corridos[est.corridos.length - 1].interprete = nombre;
    return null;
  }
  // sin archivo, lee su programa de la entrada: es código, no comandos de shell; si llama a un shell, la duda, y si no se
  // sabe qué le llega, también (T-1010: `python3 - <<EOF … os.system(…)`, `curl … | python3`)
  if (alEntrar) {
    if (alEntrar.archivos) {
      for (const f of alEntrar.archivos) {
        correr(null, 'entrada', false, est, lugarDe(f, est));
        est.interpreteDe.set(est.corridos[est.corridos.length - 1], nombre);
        est.corridos[est.corridos.length - 1].interprete = nombre;
      }
    } else if (typeof alEntrar.texto === 'string') { est.textos.push(alEntrar.texto); dudaDeCodigo(nombre, alEntrar.texto, est); }
    else est.dudas.push(`lo que le llega a ${nombre} por la entrada no se sabe`);
  }
  return null;
}

/**
 * `parallel`: como `xargs`, el comando que arma con cada valor. Los valores van detrás de `:::` (o, sin `:::`, por la
 * entrada); `{}` es el lugar de cada uno, y si no está, van al final.
 */
function leerParallel(w, crudas, ctx) {
  const conValor = new Set(['-j', '-P', '--jobs', '--halt', '-S', '-d', '--delimiter', '-I',
    '--results', '--tmpdir', '-n', '-N', '-L', '--max-args', '--timeout', '--delay', '--retries']);
  if (w.includes('--dry-run')) return null;                           // sólo muestra lo que correría
  let reemplazo = '{}';
  let n = 1;
  for (; n < w.length; n++) {
    const a = w[n];
    if (a === null || !/^-/.test(a)) break;
    if (a === '--') { n++; break; }
    if (a === '-I') reemplazo = w[n + 1];
    if (conValor.has(a)) n++;
  }
  const corte = w.findIndex((x, k) => k >= n && x !== null && /^:::[+]?$|^::::$/.test(x));
  const fin = corte < 0 ? w.length : corte;
  const comando = w.slice(n, fin);
  if (!comando.length) return null;
  const sub = { ...ctx, via: 'parallel', alEntrar: null };
  let valores = null;
  if (corte >= 0 && w[corte] !== '::::') valores = w.slice(corte + 1).filter((x) => x === null || !/^:::/.test(x));
  else if (corte < 0 && ctx.alEntrar && typeof ctx.alEntrar.texto === 'string') valores = ctx.alEntrar.texto.split('\n').map((x) => x.trim()).filter(Boolean);
  const crudasDelComando = crudas.slice(n, fin);
  if (valores === null || valores.some((x) => x === null)) {
    const usa = comando.some((x) => x !== null && reemplazo !== null && x.includes(reemplazo));
    clasificar(usa ? comando.map((x) => (x !== null && x.includes(reemplazo) ? null : x)) : [...comando, null], [...crudasDelComando, null], sub);
    return null;
  }
  for (const v of valores.slice(0, 64)) {
    const usa = comando.some((x) => x !== null && reemplazo !== null && x.includes(reemplazo));
    clasificar(usa ? comando.map((x) => (x === null ? null : x.split(reemplazo).join(v))) : [...comando, v], crudasDelComando, sub);
  }
  return null;
}

/** `xargs`: el comando que arma con lo que recibe (lo que imprime el comando de antes, si se sabe). */
function leerXargs(w, crudas, ctx) {
  const { alEntrar } = ctx;
  const conValor = new Set(['-n', '-L', '-P', '-s', '-d', '-E', '-a', '-l', '--max-args', '--max-lines', '--max-procs',
    '--max-chars', '--delimiter', '--arg-file']);
  let reemplazo = null;
  let n = 1;
  for (; n < w.length; n++) {
    const a = w[n];
    if (a === null) break;
    if (a === '--') { n++; break; }
    if (a === '-I' || a === '-J' || a === '--replace') { reemplazo = w[n + 1]; n++; continue; }
    if (/^-I./.test(a)) { reemplazo = a.slice(2); continue; }
    if (a === '-i' || /^--replace=/.test(a)) { reemplazo = a.includes('=') ? a.slice(a.indexOf('=') + 1) : '{}'; continue; }
    if (/^-i./.test(a)) { reemplazo = a.slice(2); continue; }
    if (conValor.has(a)) { n++; continue; }
    if (/^-/.test(a)) continue;
    break;
  }
  const comando = w.slice(n);
  const crudasDelComando = crudas.slice(n);
  if (!comando.length) return null;                                   // xargs solo hace echo
  const recibe = alEntrar && typeof alEntrar.texto === 'string'
    ? (reemplazo !== null ? alEntrar.texto.split('\n') : alEntrar.texto.split(/\s+/)).map((x) => x.trim()).filter(Boolean)
    : null;
  const sub = { ...ctx, via: 'xargs', alEntrar: null };
  if (recibe === null) {
    // no se sabe qué recibe: cada lugar suyo vale «no sé»
    const palabras = reemplazo !== null ? comando.map((x) => (x !== null && x.includes(reemplazo) ? null : x)) : [...comando, null];
    clasificar(palabras, [...crudasDelComando, null], sub);
    return null;
  }
  if (reemplazo !== null) {
    for (const r of recibe.slice(0, 64)) clasificar(comando.map((x) => (x === null ? null : x.split(reemplazo).join(r))), crudasDelComando, sub);
  } else clasificar([...comando, ...recibe], crudasDelComando, sub);
  return null;
}

/**
 * Lo escrito que el mismo comando corre después. Sigue las copias (`cp`, `mv`, `install`, `ln`) en orden: el destino de
 * una copia de algo escrito también es algo escrito. Una ruta que no se sabe (una carpeta sin leer) se compara por el
 * nombre del archivo; un patrón igual (`"$D/x.sh"` en los dos lados) es el mismo archivo.
 */
function cruzarLoEscrito(est) {
  const eventos = [
    ...est.escrituras.map((e) => ({ tipo: 'escribe', e })),
    ...est.copias.map((c) => ({ tipo: 'copia', c })),
    ...est.corridos.map((c) => ({ tipo: 'corre', c })),
  ].sort((a, b) => (est.sinOrden ? (a.tipo === 'corre') - (b.tipo === 'corre') : 0) || (a.e || a.c).paso - (b.e || b.c).paso);
  const escritos = [];                                                // { ruta, nombre, patron, escritura }
  const base = (x) => (x.nombre ? String(x.nombre).replace(/^.*\//, '') : null);
  // el disco de la Mac no distingue mayúsculas: `/tmp/A.sh` y `/tmp/a.sh` son el mismo archivo
  const igual = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
  const comodin = (r) => /[*?[]/.test(String(r));
  // un comodín del shell (`/tmp/*.sh`: no cruza carpetas) o un patrón de lo que no se sabe (`*/x.sh`: cualquier cosa)
  // contra una ruta
  // cada patrón se arma una sola vez por lectura: con cientos de escrituras y miles de cosas corridas, armarlo en cada
  // par era casi todo el tiempo del freno (T-1559)
  const expresiones = new Map();
  const calza = (glob, ruta, cualquierCosa) => {
    const clave = `${cualquierCosa ? 1 : 0}${glob}`;
    let re = expresiones.get(clave);
    if (re === undefined) { re = armarCalce(glob, cualquierCosa); expresiones.set(clave, re); }
    if (re === true) return true;
    // la expresión se arma recién al usarla: una demasiado grande falla acá, y ante la duda, calza
    try { return re.test(String(ruta).toLowerCase()); } catch { expresiones.set(clave, true); return true; }
  };
  // la expresión de un patrón, o `true` si calza con todo (`[[:alpha:]]`, o una que no se puede armar)
  const armarCalce = (glob, cualquierCosa) => {
    const g = String(glob).toLowerCase();
    let re = '';
    for (let i = 0; i < g.length; i++) {
      const ch = g[i];
      if (ch === '*') re += cualquierCosa ? '.*' : '[^/]*';
      else if (ch === '?') re += cualquierCosa ? '.' : '[^/]';
      else if (ch === '[') {
        const cierre = g.indexOf(']', i + 2);
        if (cierre < 0) { re += '\\['; continue; }
        if (g.slice(i, cierre).includes('[:')) return true;          // `[[:alpha:]]`: ante la duda, calza
        re += `[${g.slice(i + 1, cierre).replace(/^!/, '^').replace(/\\/g, '\\\\')}]`;
        i = cierre;
      } else re += ch.replace(/[.+^${}()|\]\\]/g, '\\$&');
    }
    try { return new RegExp(`^${re}$`); } catch { return true; }
  };
  // `x{a,b}.sh` deja su patrón como las palabras que salen, separadas por un espacio: cada una es un archivo
  // (una vez por patrón: lo escrito con llaves se compara con cada cosa corrida)
  const alternativasDe = new Map();
  const alternativas = (x) => {
    const patron = String(x.patron);
    let alt = alternativasDe.get(patron);
    if (!alt) {
      alt = patron.split(' ').filter((p) => p && /[^*?]/.test(p))
        .map((p) => ({ ruta: p.startsWith('/') ? p : null, nombre: p, patron: comodin(p) ? p : null }));
      alternativasDe.set(patron, alt);
    }
    return alt;
  };
  const conLlaves = (x) => !x.ruta && x.patron && /\s/.test(x.patron) && /\{[^},]*,[^}]*\}/.test(String(x.nombre || ''));
  const nombreIlegible = (x) => !x.ruta && !x.patron && (!x.nombre || /[$`]/.test(String(x.nombre)));
  const mismo = (a, b) => {
    if (conLlaves(a)) return alternativas(a).some((x) => mismo(x, b));
    if (conLlaves(b)) return alternativas(b).some((x) => mismo(a, x));
    // un destino que no se sabe (`> "$F"`) y un comodín corrido (`bash /tmp/*.sh`): el comodín puede alcanzarlo
    if ((nombreIlegible(a) && b.ruta && comodin(b.ruta)) || (nombreIlegible(b) && a.ruta && comodin(a.ruta))) return true;
    if (a.ruta && b.ruta) {
      if (comodin(b.ruta) !== comodin(a.ruta)) return comodin(b.ruta) ? calza(b.ruta, a.ruta, false) : calza(a.ruta, b.ruta, false);
      return igual(a.ruta, b.ruta);
    }
    // dos patrones (`$D/x.sh` escrito y `$D/*.sh` corrido): calzan si uno alcanza al otro
    if (a.patron && b.patron) return igual(a.patron, b.patron) || calza(b.patron, a.patron, true) || calza(a.patron, b.patron, true);
    if (b.patron && a.ruta) return calza(b.patron, a.ruta, true);
    if (a.patron && b.ruta) return calza(a.patron, b.ruta, true);
    const na = base(a); const nb = base(b);
    // un patrón (`$D/x.sh`) contra un nombre cuya carpeta no se sabe (`x.sh` tras un `cd $D`): por el último tramo,
    // si ese tramo dice algo (un `*` solo, de una variable entera, no empareja con un nombre legible)
    const ultimo = (p) => String(p).replace(/^.*\//, '');
    if (b.patron && !a.ruta && !a.patron && na && /[^*?]/.test(ultimo(b.patron))) return calza(ultimo(b.patron), na, false);
    if (a.patron && !b.ruta && !b.patron && nb && /[^*?]/.test(ultimo(a.patron))) return calza(ultimo(a.patron), nb, false);
    return !!(na && nb && igual(na, nb) && !a.patron && !b.patron);
  };
  const mismoLugar = est.plataforma === 'win32' ? conLaUnidadTambien(mismo) : mismo;
  // `mismo` mira sólo la ruta, el nombre y el patrón de cada lado. Lo corrido que se repite (el mismo programa en cada
  // renglón de un guion grande) se compara una vez con cada escritura: se guarda hasta dónde se miró la lista de lo
  // escrito, que sólo crece, y lo que calzó, en el orden de la lista (T-1559)
  const claveDe = (x) => JSON.stringify([x.ruta ?? null, x.nombre ?? null, x.patron ?? null]);
  const yaMirado = new Map();                                         // clave de lo corrido → { hasta, calzan }
  const paresVistos = new Map();                                      // clave de lo escrito y de lo corrido → si calzan
  const escritosQueCalzan = (c) => {
    const clave = claveDe(c);
    let m = yaMirado.get(clave);
    if (!m) { m = { hasta: 0, calzan: [] }; yaMirado.set(clave, m); }
    for (; m.hasta < escritos.length; m.hasta++) {
      const x = escritos[m.hasta];
      if (x.clave === undefined) x.clave = claveDe(x);
      const par = `${x.clave}\u0000${clave}`;
      let calzan = paresVistos.get(par);
      if (calzan === undefined) { calzan = mismoLugar(x, c); paresVistos.set(par, calzan); }
      if (calzan) m.calzan.push(x);
    }
    return m.calzan;
  };
  const out = [];
  for (const ev of eventos) {
    if (ev.tipo === 'escribe') escritos.push({ ruta: ev.e.ruta, nombre: ev.e.nombre, patron: ev.e.patron, escritura: ev.e });
    else if (ev.tipo === 'copia') {
      for (const d of ev.c.desde) {
        const previo = escritos.find((x) => mismoLugar(x, d));
        if (!previo) continue;
        const hacia = [];
        const nombre = base(d);
        if (ev.c.esCarpeta !== true) hacia.push(ev.c.hasta);
        if (ev.c.esCarpeta !== false && nombre && ev.c.hasta.nombre) {
          const n = `${String(ev.c.hasta.nombre).replace(/\/+$/, '')}/${nombre}`;
          hacia.push({ ruta: rutaCanonica(n, null, est.home, est.plataforma) || (ev.c.hasta.ruta ? `${ev.c.hasta.ruta}/${nombre}` : null), nombre: n, patron: null });
        }
        for (const h of hacia) escritos.push({ ruta: h.ruta, nombre: h.nombre, patron: h.patron, escritura: previo.escritura });
      }
    } else {
      // cada escritura que puede ser ese archivo: la última es lo que corre, y con `>>` también las de antes
      const previos = escritosQueCalzan(ev.c);
      const vistas = new Set();
      for (const previo of previos) {
        if (vistas.has(previo.escritura)) continue;
        vistas.add(previo.escritura);
        out.push({ ruta: ev.c.ruta, nombre: ev.c.nombre, escritura: previo.escritura, corrido: ev.c });
      }
      // lo corrido que no se sabe cuál archivo es (`bash "$F"`) puede ser cualquiera de lo escrito antes: va con
      // `dudoso`, y cada freno decide qué hace con la duda
      if (!ev.c.ruta && !ev.c.patron && (!ev.c.nombre || /[$`]/.test(String(ev.c.nombre)))) {
        for (const x of escritos) {
          if (vistas.has(x.escritura)) continue;
          vistas.add(x.escritura);
          out.push({ ruta: null, nombre: ev.c.nombre, escritura: x.escritura, corrido: ev.c, dudoso: true });
        }
      }
    }
  }
  return out;
}

// ── 8. las fichas de un comando de plataforma (U1b: lo que era command-tokens.js, movido tal cual) ──────────────────
// Adentro de su propia función: sus nombres (`segmentos`, `FIN_DE_LINEA`…) no pisan los de arriba. El nombre viejo
// sigue cargando lo mismo: es un reenvío a `fichasDePlataforma`.
const fichasDePlataforma = (() => {
/**
 * scripts/lib/command-tokens.js — cómo leer un comando de terminal sin dejarse engañar, sin saber de qué plataforma es.
 *
 * Lo usan los frenos y los avisos que leen un comando, y los lectores de cada plataforma (`integrations/<conector>/
 * scripts/command-reader.js`), que se arman encima: el conector sabe qué subcomando publica y qué banderas importan;
 * acá está lo que vale para cualquier programa. Un regex de una línea por hook se equivoca en seis cosas: una bandera
 * escrita dentro del título cuenta como bandera; dos comandos encadenados con `&&` se juzgan por las banderas del
 * primero; la forma corta `--flag` (que vale `true`) se lee como su siguiente token; el último valor repetido es el que
 * toma el programa, no el primero; `--flag yes` también es cierto; y una continuación de línea (`\` + salto) no es un
 * valor.
 *
 * 🔴 UN SOLO RECORRIDO DEL TEXTO. Con varios recorridos con conciencia de comillas —partir en segmentos, vaciar las
 * cadenas, buscar cada bandera— las banderas se buscarían sobre el texto ya vaciado, y `--flag "true"` se leería como
 * vacío y quedaría BLOQUEADO. Un freno que corta el camino correcto se apaga. Por eso el texto se recorre UNA vez y se
 * parte en fichas; cada ficha sabe si empezó entre comillas, que es lo único que hace falta para distinguir «esto es una
 * bandera» de «esto es el título que la menciona».
 *
 * Qué NO resuelve, a propósito: sustitución de comandos (`$(…)`), heredocs, backticks. No los expande: en una bandera
 * que el freno juzga, un valor así es ilegible y es una falta, y lo que se ve no puede decir lo que no tiene.
 */

const CIERTO = new Set(['true', 't', 'yes', 'y', '1']);
const FALSO = new Set(['false', 'f', 'no', 'n', '0']);

/**
 * Parte el comando en FICHAS y operadores, en un solo recorrido.
 *
 * Cada ficha es `{ texto, esBandera }`: `texto` es el contenido ya sin comillas, y `esBandera`
 * dice si la ficha EMPEZÓ fuera de comillas — lo único que separa una bandera de verdad
 * (`--squash false`) de un título que la nombra (`--title "usá --squash false"`). Un valor entre
 * comillas (`--flag "true"`) es un valor normal: las comillas no lo cambian.
 *
 * `\` + salto de línea se quita (así lo lee la terminal): un comando partido en varias líneas es UN comando.
 *
 * `expande`: la ficha trae algo que la terminal va a reemplazar antes de correr el comando
 * —`$nombre`, `${…}`, `$(…)` o comillas invertidas, fuera de comillas simples y sin barra delante—. Su `texto` es lo
 * escrito, no lo que va a llegar: quien necesita el texto de verdad (el lector de `gh`) lo da por ilegible.
 *
 * `partida`: la expansión está FUERA de comillas. La terminal parte su resultado en palabras, así que puede meter una
 * bandera que el comando no muestra (`--title $T`). Adentro de comillas dobles (`--title "$T"`) queda una sola palabra.
 *
 * Qué iba entre comillas (T-922), para el freno que necesita saber si lo que arma la terminal llega como UNA palabra:
 *   · `comillas`: `'dobles'`, `'simples'` o `'ansi'` (`$'…'`) si la ficha entera iba en un solo tipo de comillas
 *     (`"$n"`, `'a b'`, también `"a""b"`); `'varias'` si iba toda entre comillas, de más de un tipo (`"a"'b'`); `null`
 *     si tiene alguna parte sin comillas.
 *   · `parteLibre`: tiene algo fuera de comillas (`-F n="$n"` la tiene: `-F` no; `n=` sí).
 *   · `unaSola`: lo que arme la terminal llega como UNA palabra. No con una expansión sin comillas (`partida`), ni con
 *     un comodín sin comillas (`"$d"/*`), ni con las que adentro de comillas dobles se abren en varias: `"$@"`,
 *     `"${a[@]}"` y las de zsh, `"$a[@]"`, `"$=a"`, `"${=a}"`, `"${(f)a}"`, `"${${a}[@]}"`. Cualquier `${…}` con una `@`, una
 *     `(`, un `=` delante o otro `${` adentro cuenta como tal: de más, nunca de menos.
 * Son datos: ningún freno los usa todavía para dejar pasar algo.
 */
const FIN_DE_LINEA = new Set(['\n', '\r', ' ', ' ']);

/** La línea sin los espacios ni tabs de sus costados (sólo esos dos: así lee la terminal el cierre de un bloque). */
function sinBordes(linea) {
  let a = 0;
  let b = linea.length;
  while (a < b && (linea[a] === ' ' || linea[a] === '\t')) a++;
  while (b > a && (linea[b - 1] === ' ' || linea[b - 1] === '\t')) b--;
  return linea.slice(a, b);
}

// `{…,…}` o `{…..…}` sin comillas, con partes citadas o escapadas adentro (`{"a b",dev}`, `{x,\ dev}`).
const LLAVES = /^\{(?:\\.|[^{}\s"'\\]|"(?:\\.|[^"\\])*"|'[^']*')*(?:,|\.\.)(?:\\.|[^{}\s"'\\]|"(?:\\.|[^"\\])*"|'[^']*')*\}/;

function fichas(cmd, opts = {}) {
  // `powershell`: el comando lo escribió la herramienta de PowerShell. Ahí la barra invertida NO escapa nada (es parte
  // de las rutas: `C:\tools\gh.exe`) y el renglón se continúa con una comilla invertida, no con una barra.
  const ps = Boolean(opts && opts.powershell);
  // la barra al final del renglón se QUITA junto con el salto, como hace la terminal: `cre\<salto>ate` es `create` y
  // `g\<salto>h` es `gh` (con un espacio en su lugar eran dos palabras, y el comando partido así no se reconocía)
  // (sólo la barra que no está escapada: `\\` antes del salto es una barra escrita, y el salto queda; si se la comiera,
  // adentro de `$'…'` quedaría un `\'` que no cierra la cadena)
  const s = ps ? String(cmd || '').replace(/`\r?\n/g, '') : String(cmd || '').replace(/(?<!\\)((?:\\\\)*)\\\r?\n/g, '$1');
  const out = [];
  let texto = '';
  let abierta = false;      // hay ficha en curso
  let empezoLibre = false;  // …y empezó fuera de comillas
  let expande = false;      // …y trae una expansión de la terminal
  let partida = false;      // …fuera de comillas
  let escapada = false;     // …y lleva un carácter escapado con barra (`\>` es texto, no una redirección)
  let libre = false;        // …y tiene algo fuera de comillas
  let tipos = new Set();    // …los tipos de comillas que abrió
  let seAbre = false;       // …y trae algo que se abre en varias palabras (`"$@"` adentro de comillas, un comodín afuera)
  let libreSinElPeso = null; // lo que valía `libre` antes del `$` de un `$"…"` (ese `$` es parte del citado)
  let q = null;

  const cerrar = () => {
    if (abierta) {
      const comillas = libre ? null : tipos.size === 1 ? { '"': 'dobles', "'": 'simples', "$'": 'ansi' }[[...tipos][0]] : tipos.size ? 'varias' : null;
      out.push({ texto, esBandera: empezoLibre, expande, partida, escapada, comillas, parteLibre: libre, unaSola: !partida && !seAbre });
    }
    texto = ''; abierta = false; empezoLibre = false; expande = false; partida = false; escapada = false;
    libre = false; tipos = new Set(); seAbre = false; libreSinElPeso = null;
  };
  // adentro de comillas dobles, lo que se abre en varias palabras, por LISTA CERRADA de lo que queda una sola: `$n`,
  // `$1`, `$*`, `$#`, `$?`, `$$`, `$!`, `$-`, `$n[3]`, y entre llaves sólo `${n}`, `${n[3]}`, `${#n}`, `${1}`. Todo lo
  // demás cuenta como que se abre: `$@`, `$a[@]`, las banderas de zsh (`$=n` se parte aun entre comillas, `$^n`,
  // `$~n`), y cualquier otro `${…}` (`${a[@]}`, `${=a}`, `${(f)a}`, el «zip» de zsh `${n:^m}`): de más, nunca de menos
  const abreEnVarias = (i) => {
    const resto = s.slice(i, i + 4096);
    if (/^\$[A-Za-z_][A-Za-z0-9_]*\[/.test(resto)) return !/^\$[A-Za-z_][A-Za-z0-9_]*\[\d+\]/.test(resto);
    // un parámetro suelto queda uno, salvo que lo siga un subíndice (`"$*[@]"` en zsh se abre en uno por parámetro)
    const suelto = /^\$(?:[A-Za-z_][A-Za-z0-9_]*|[0-9*#?$!-])/.exec(resto);
    if (suelto) return resto[suelto[0].length] === '[';
    // `"$(…)"` y la comilla invertida entre comillas dobles quedan una sola palabra
    if (s[i] === '`' || s[i + 1] === '(') return false;
    if (s[i + 1] !== '{') return true;
    let hondo = 0;
    let k = i + 1;
    for (; k < s.length; k += 1) {
      if (s[k] === '{') hondo += 1;
      else if (s[k] === '}') { hondo -= 1; if (hondo === 0) break; }
    }
    const adentro = s.slice(i + 2, k);
    // sin cierre no se sabe: se abre
    return k >= s.length || !/^(?:#?[A-Za-z_][A-Za-z0-9_]*(?:\[\d+\])?|#?\d+)$/.test(adentro);
  };
  // `$5`, `$@`, `$?` también se reemplazan (un parámetro de la terminal); un `$` suelto o al final, no
  // (`$[…]` es una cuenta en bash y zsh; `$=VAR`, `$~VAR`, `$^VAR`, `$+VAR` son de zsh, la terminal de una Mac)
  const abreExpansion = (c, n) => c === '`' || (c === '$' && n !== undefined && /[A-Za-z_{(0-9@*#?$!\-[=~^+]/.test(n));

  // Heredocs: `<<[-]['"]?PALABRA['"]?` … hasta la línea que sólo dice PALABRA. Todo eso es TEXTO.
  // 🔴 Sólo cuenta el `<<` que está FUERA de comillas: buscado en el texto crudo, un
  // `echo "ejemplo: cat <<EOF"` abriría un bloque que no existe, y todo lo que siguiera —los comandos de los renglones
  // de abajo— se tragaría como cuerpo. Por eso acá sólo se ANOTAN los candidatos, y cada uno se abre cuando el
  // recorrido llega a su `<<` sin estar adentro de una cadena. (`<<<` es un texto de entrada, no un bloque.)
  // El delimitador puede llevar una barra delante (`<<\EOF`) y guiones o puntos adentro (`<<'FIN-1'`). Y un `<<` adentro
  // de una cuenta (`$((1<<b))`) es un corrimiento de bits, no un bloque.
  const candidatos = new Map();
  for (const m of s.matchAll(/(?<!<)<<(?!<)-?\s*(["']?)\\?([A-Za-z_][A-Za-z0-9_.-]*)\1/g)) {
    const finLinea = s.indexOf('\n', m.index);
    if (finLinea === -1) continue;
    const antes = s.slice(s.lastIndexOf('\n', m.index) + 1, m.index);
    if (antes.split('((').length > antes.split('))').length) continue;
    // el cierre es la primera línea que, sin espacios ni tabs a los costados, es el delimitador: se compara el texto,
    // sin armar una expresión con él (el delimitador viene del comando). Una línea termina en \n, \r, U+2028 o U+2029,
    // así que `FIN\r\n` (un comando escrito en Windows) cierra
    let fin = -1;
    for (let a = finLinea + 1; a <= s.length;) {
      let b = a;
      while (b < s.length && !FIN_DE_LINEA.has(s[b])) b++;
      if (sinBordes(s.slice(a, b)) === m[2]) { fin = a; break; }
      a = b + 1;
    }
    candidatos.set(m.index, [finLinea + 1, fin === -1 ? s.length : fin]);
  }
  const cuerpos = [];
  const enHeredoc = (i) => cuerpos.some(([a, b]) => i >= a && i < b);

  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    const n = s[i + 1];

    if (!q && enHeredoc(i)) { cerrar(); continue; }
    if (!q && candidatos.has(i)) cuerpos.push(candidatos.get(i));

    if (q === "$'") {
      // El citado ANSI-C (`$'…'`): la barra escapa lo que sigue, y `\'` es una comilla del texto, no el cierre. Leído
      // como una comilla simple común, el lector se desincroniza: invierte qué está entre comillas y puede abrir un
      // bloque `<<PALABRA` que está adentro de una cadena. La comilla y la barra escapadas quedan como el carácter; las
      // demás secuencias (`\n`, `\x62`) quedan escritas: el texto ya cuenta como armado por la terminal (`expande`).
      if (c === '\\' && n !== undefined) { texto += n === "'" || n === '\\' ? n : c + n; i++; continue; }
      if (c === "'") { q = null; continue; }
      texto += c;
      continue;
    }
    if (q) {
      // Entre comillas dobles la terminal sólo se come la barra delante de `$`, de una comilla invertida, de `"` y de
      // otra barra; delante de cualquier otra cosa la barra QUEDA (`"C:\Users\x"` se publica con sus barras). Sacarlas
      // todas esconde una ruta de máquina de Windows y deja ilegible la ruta de un archivo.
      if (c === '\\' && q === '"' && !ps && n !== undefined && /[$`"\\]/.test(n)) { texto += n; i++; continue; }
      if (c === q) { q = null; continue; }
      if (q === '"' && abreExpansion(c, n)) { expande = true; if (abreEnVarias(i)) seAbre = true; }
      texto += c;
      continue;
    }

    if (c === '"' || c === "'") {
      if (!abierta) { abierta = true; empezoLibre = false; }
      // `$"…"`: el `$` de delante es parte del citado, no una parte sin comillas
      if (c === '"' && libreSinElPeso !== null) libre = libreSinElPeso;
      libreSinElPeso = null;
      tipos.add(c);
      q = c;
      continue;
    }

    if ((c === '&' && n === '&') || (c === '|' && n === '|')) { cerrar(); out.push({ op: c + c }); i++; continue; }
    // 🔴 El `&` suelto (segundo plano) TAMBIÉN separa: `prog create --flag true & prog create`
    // son dos comandos, y juzgarlos como uno le regalaría al segundo las banderas del primero.
    // No confundirlo con las redirecciones: en `2>&1` el `&` viene
    // detrás de un `>`, y en `&>` lo precede.
    if (c === '&' && s[i - 1] !== '>' && n !== '>') { cerrar(); out.push({ op: '&' }); continue; }
    // Una sustitución de comandos ES un comando: `PR=$(prog create …)` tiene que juzgarse
    // igual que si estuviera suelto: si no, el mismo comando tendría veredictos opuestos según un espacio de más.
    if (c === '$' && n === '(') { cerrar(); out.push({ op: '$(' }); i++; continue; }
    if (c === '(' || c === ')' || c === '`') { cerrar(); out.push({ op: c }); continue; }
    if (c === ';' || c === '|' || c === '\n') { cerrar(); out.push({ op: c === '\n' ? '\n' : c }); continue; }
    if (c === ' ' || c === '\t' || c === '\r') { cerrar(); continue; }
    // Un comentario se descarta hasta el fin de línea. Sin esto, un `# don't …` deja una comilla
    // abierta que se traga el comando de la línea siguiente.
    if (c === '#' && !abierta) { while (i < s.length && s[i] !== '\n') i++; out.push({ op: '\n' }); continue; }
    if (c === '\\' && n !== undefined && !ps) { if (!abierta) { abierta = true; empezoLibre = true; } escapada = true; libre = true; texto += n; i++; continue; }

    if (!abierta) { abierta = true; empezoLibre = true; }
    const libreAntes = libre;
    libre = true;
    // un comodín sin comillas: la terminal lo abre en un argumento por archivo
    if (c === '*' || c === '?' || c === '[') seAbre = true;
    if (c === '$' && n === '"' && !ps) libreSinElPeso = libreAntes;
    // `$'…'` abre el citado ANSI-C, con sus escapes (arriba). En PowerShell `$'` no es eso: sigue siendo `$` y una comilla
    // `$$` es el número del proceso: el `$` de atrás no abre nada, y una comilla que lo siga es una comilla simple común
    if (c === '$' && n === '$') { expande = true; partida = true; texto += '$$'; i++; continue; }
    if (c === '$' && n === "'" && !ps) { expande = true; libre = libreAntes; tipos.add("$'"); texto += c; q = "$'"; i++; continue; }
    // fuera de comillas también `$'…'` y `$"…"`: el citado ANSI-C arma el texto (`$'\x62'` es una letra)
    if (abreExpansion(c, n)) { expande = true; partida = true; } else if (c === '$' && (n === "'" || n === '"')) expande = true;
    // `{a,b}` y `{a..c}` sin comillas: la terminal los abre en varias palabras (`-s{x,dev}` es `-sx -sdev`), también
    // con comillas adentro de las llaves, aunque lo citado lleve espacios (`-s{x,"dev"}`, `-s{"a b",dev}`)
    else if (c === '{' && LLAVES.test(s.slice(i))) { expande = true; partida = true; }
    texto += c;
  }
  cerrar();
  return out;
}

/**
 * Los segmentos del comando: cada comando se juzga solo, con SUS banderas — nunca
 * con las del vecino encadenado por `&&`, `;` o `|`. Devuelve arreglos de fichas. `opts.powershell`: lo escribió la
 * herramienta de PowerShell (ver `fichas`).
 */
function segmentos(cmd, opts = {}) {
  const out = [];
  let cur = [];
  let entreComillasInvertidas = false;
  for (const f of fichas(cmd, opts)) {
    if (f.op !== undefined) {
      // `sigueSustitucion`: el segmento termina donde abre una sustitución sin comillas, y lo que ella devuelva se suma a
      // sus argumentos
      const abre = f.op === '$(' || (f.op === '`' && !entreComillasInvertidas);
      if (f.op === '`') entreComillasInvertidas = !entreComillasInvertidas;
      if (cur.length) { if (abre) cur.sigueSustitucion = true; out.push(cur); }
      cur = [];
      continue;
    }
    cur.push(f);
  }
  if (cur.length) out.push(cur);
  return out;
}

/**
 * Valor de `--nombre` en un segmento, como lo entiende un lector de opciones al estilo argparse: el ÚLTIMO gana; formas
 * `--nombre valor`, `--nombre=valor` y `--nombre` a secas (que para las banderas de tres estados
 * vale `true`). Devuelve el valor TAL CUAL: un nombre de rama distingue mayúsculas, y el mensaje
 * del freno lo pega en una invocación que el dev copia. Lo booleano se compara con esCierto/esFalso,
 * que sí ignoran mayúsculas. `null` si no está. Sólo cuentan las fichas que empezaron fuera de
 * comillas: lo escrito dentro de un título no es una bandera.
 */
function flagDe(seg, nombre, corta = null) {
  const nombres = corta ? [`--${nombre}`, `-${corta}`] : [`--${nombre}`];
  let val = null;
  for (let i = 0; i < seg.length; i++) {
    const f = seg[i];
    if (!f.esBandera) continue;
    const igual = nombres.find((n) => f.texto === n || f.texto.startsWith(`${n}=`));
    if (!igual) continue;
    if (f.texto.startsWith(`${igual}=`)) { val = f.texto.slice(igual.length + 1); continue; }
    const sig = seg[i + 1];
    // Sin valor detrás, o con otra bandera detrás: forma corta — vale `true`.
    val = (!sig || (sig.esBandera && /^-/.test(sig.texto))) ? 'true' : sig.texto;
  }
  return val === null ? null : String(val);
}

/**
 * Valor de una bandera en todas las formas en que la lee un lector al estilo argparse: `--nombre valor`, `--nombre=valor`, un prefijo
 * (`--sour dev` es `--source-branch`), la corta separada (`-s dev`), con `=` (`-s=dev`) y pegada (`-sdev`). Gana la
 * última. Un prefijo que sirve para dos banderas lo rechaza el programa antes de correr, así que leerlo como ésta no deja pasar
 * nada. Devuelve `{ texto, literal }` o `null`. `literal` es falso si el valor lo arma la terminal (una expansión), si
 * trae un `*`, `?` o `[` (git no los admite en una rama) o si empieza con `@` (hay programas que lo leen de un archivo).
 * `flagDe` sigue leyendo sólo las formas largas y la corta separada: lo usan otros lectores que esto no cambia.
 *
 * `desde(seg)` elige las fichas que se miran: el lector de un conector le pasa sólo las de después de su programa (el
 * `-s` de `timeout -s KILL` no es el origen); sin él, el segmento entero. Lee también una bandera escrita entre
 * comillas (`'--source-branch' main`): la terminal saca las comillas y el programa la lee como bandera. Con un espacio
 * adentro, argparse decide por la forma: la corta sigue siendo bandera con el resto como valor (`'-s dev'` es ` dev`),
 * igual que la larga con `=`; la larga sin `=` (`'--title usá'`) es texto.
 */
const esOpcion = (t) => /^-[^-\s]/.test(t) || /^--[^=\s]*(?:=|$)/.test(t);
function valorDe(seg, nombre, corta = null, { desde = (s) => s } = {}) {
  const largo = `--${nombre}`;
  const esPrefijo = (n) => n.length > 2 && largo.startsWith(n);
  const leer = (texto, expande) => ({ texto: String(texto), literal: !expande && !/[*?[]/.test(texto) && !String(texto).startsWith('@') });
  const pedido = desde(seg);
  let val = null;
  for (let i = 0; i < pedido.length; i++) {
    const f = pedido[i];
    if (!esOpcion(f.texto)) continue;
    const t = f.texto;
    if (t.startsWith('--')) {
      const igual = t.indexOf('=');
      const n = igual === -1 ? t : t.slice(0, igual);
      if (!esPrefijo(n)) continue;
      if (igual !== -1) { val = leer(t.slice(igual + 1), f.expande); continue; }
    } else if (corta && t.startsWith(`-${corta}`) && !t.startsWith('--')) {
      const resto = t.slice(2);
      if (resto) { val = leer(resto.startsWith('=') ? resto.slice(1) : resto, f.expande); continue; }
    } else continue;
    const sig = pedido[i + 1];
    // Sin valor detrás, o con otra bandera detrás: forma corta — vale `true`.
    val = (!sig || esOpcion(sig.texto)) ? leer('true', false) : leer(sig.texto, sig.expande);
  }
  return val;
}

// Una palabra del comando: la que empezó fuera de comillas, o la citada sin espacios adentro (`'prog' sub "create"`
// es el mismo comando para la terminal). Un texto citado con espacios adentro, como el de un `echo`, no lo es.
const esPalabra = (f) => f.esBandera || !/\s/.test(f.texto);

const esCierto = (v) => v !== null && v !== undefined && CIERTO.has(String(v).toLowerCase());
const esFalso = (v) => v !== null && v !== undefined && FALSO.has(String(v).toLowerCase());

const pideAyuda = (seg) => seg.some((f) => f.esBandera && (f.texto === '--help' || f.texto === '-h'));

/**
 * Texto del segmento, para el mensaje del freno y la línea que deja en bypass.log. Es fiel: partido de nuevo con
 * `fichas`, da las mismas fichas (el texto y si empezó fuera de comillas). Entre comillas simples nada se lee de otra
 * forma —ni la barra, ni `$`, ni un salto de línea—, así que lo que no es un carácter común va ahí, con la comilla simple
 * de adentro como `'\''`. Una ficha libre deja afuera su primer carácter (escapado con la barra si hace falta), para
 * seguir empezando fuera de comillas.
 */
function textoDe(seg) {
  const simple = (t) => `'${t.replace(/'/g, "'\\''")}'`;
  const comun = (t) => /^[A-Za-z0-9_./:=,@%+-]*$/.test(t);
  return seg.map((f) => {
    const t = String(f.texto);
    if (!f.esBandera) return simple(t);
    if (comun(t)) return t;
    const primero = /[A-Za-z0-9_./:=,@%+-]/.test(t[0]) ? t[0] : `\\${t[0]}`;
    const resto = t.slice(1);
    return primero + (comun(resto) ? resto : simple(resto));
  }).join(' ');
}

/**
 * ¿El segmento arranca con el escape `TYCON_PR_BY_HAND=1` PEGADO al comando? Sólo así vale: desde
 * el entorno sería permanente y silencioso, y en cualquier otra parte del texto sería un accidente.
 * El nombre viejo de la variable sigue valiendo hasta el retiro y anota su uso.
 */
// Los nombres de cada variable de escape, pedidos al mapa de renombres una sola vez por proceso: la revisión de la noche
// llama a `tieneEscape` por cada pedido de cada comando, y cada consulta al mapa mira el disco y recorre el mapa entero.
const NOMBRES = new Map();
function tieneEscape(seg, nombre = 'TYCON_PR_BY_HAND') {
  const legacy = (() => { try { return require('./legacy-names.js'); } catch (_) { return null; } })();
  if (!NOMBRES.has(nombre)) NOMBRES.set(nombre, legacy ? legacy.envNames(nombre) : [nombre]);
  const nombres = NOMBRES.get(nombre);
  let i = 0;
  let visto = false;
  while (i < seg.length && seg[i].esBandera && /^[A-Za-z_][A-Za-z0-9_]*=/.test(seg[i].texto)) {
    const [, val] = seg[i].texto.split(/=(.*)/s);
    const cual = nombres.find((n) => seg[i].texto.startsWith(`${n}=`));
    if (cual && CIERTO.has(String(val).toLowerCase())) {
      visto = true;
      if (cual !== nombre) legacy.recordUse({ kind: 'env', old: cual, new: nombre, script: 'scripts/lib/command-tokens.js' });
    }
    i++;
  }
  // Después de las variables puede venir `command` / `env` antes del binario: el escape vale igual.
  while (i < seg.length && seg[i].esBandera && /^(command|env)$/.test(seg[i].texto)) i++;
  return visto && i < seg.length;
}

return { fichas, segmentos, flagDe, valorDe, esOpcion, esPalabra, esCierto, esFalso, pideAyuda, textoDe, tieneEscape, sinBordes, CIERTO, FALSO };
})();

// ── 9. el lector de los comandos de cada plataforma (U1b: lo que era command-readers.js, movido tal cual) ────────────
// El nombre viejo sigue cargando lo mismo: es un reenvío a `lectoresDePlataforma`.
const lectoresDePlataforma = (() => {
/**
 * scripts/lib/command-readers.js — el lector de los comandos de una plataforma, pedido por el programa que lee.
 *
 * Los frenos y los avisos que leen un comando de terminal de una plataforma (qué publica, a qué repo va, qué parte no se
 * puede leer) no cargan el lector por su ruta: lo trae el conector de esa plataforma, en
 * `integrations/<conector>/scripts/command-reader.js`, y declara en `programas` qué programas lee. El núcleo lo busca
 * por el programa.
 *
 *   lectorDe(programa)    el lector; si no hay uno solo que se pueda usar, un error (quien lo usa decide qué hace con
 *                         «no pude leer», igual que cuando el archivo faltaba).
 *   buscarLector(programa) el lector o `null`, sin tirar nunca: para un hook que viaja suelto y calla sin lector.
 * `{ raiz }` cambia el árbol donde se buscan los conectores (por defecto, el de este archivo).
 */
const fs = require('fs');
const path = require('path');

const RAIZ = path.resolve(__dirname, '..', '..');
const cache = new Map();

// 🔴 No se elige a ciegas: los frenos leen el comando con este lector. Si un lector no se pudo cargar (no se sabe qué
// programas leía) o dos conectores dicen leer el mismo programa, ninguno gana — el orden de las carpetas decidiría
// cuál frena. `lectorDe` lo dice como error (el freno cae en su «no pude leer», y frena) y `buscarLector` devuelve null.
function lectoresDe(raiz) {
  if (cache.has(raiz)) return cache.get(raiz);
  const lectores = [];
  let conectores = [];
  try { conectores = fs.readdirSync(path.join(raiz, 'integrations')).sort(); } catch { /* sin conectores: ningún lector */ }
  for (const conector of conectores) {
    const f = path.join(raiz, 'integrations', conector, 'scripts', 'command-reader.js');
    if (!fs.existsSync(f)) continue;
    try { lectores.push({ conector, lector: require(f) }); }
    catch (e) { lectores.push({ conector, error: String((e && e.message) || e).slice(0, 120) }); }
  }
  cache.set(raiz, lectores);
  return lectores;
}

/** `{ lector }` o `{ motivo }`: por qué no hay uno solo que se pueda usar. */
function elegir(programa, { raiz = RAIZ } = {}) {
  const lectores = lectoresDe(raiz);
  const rotos = lectores.filter((x) => x.error);
  if (rotos.length) return { motivo: `no se pudo cargar el lector de comandos de ${rotos.map((x) => `${x.conector} (${x.error})`).join(', ')}: no se sabe cuál lee ${programa}` };
  const suyos = lectores.filter((x) => x.lector && Array.isArray(x.lector.programas) && x.lector.programas.includes(programa));
  if (suyos.length > 1) return { motivo: `más de un lector de comandos para ${programa} (${suyos.map((x) => x.conector).join(', ')}): ninguno tapa al otro` };
  if (!suyos.length) return { motivo: `no hay lector de comandos para ${programa}: ningún conector trae scripts/command-reader.js con ese programa` };
  return { lector: suyos[0].lector };
}

function buscarLector(programa, opciones) {
  return elegir(programa, opciones).lector || null;
}

function lectorDe(programa, opciones) {
  const r = elegir(programa, opciones);
  if (!r.lector) throw new Error(r.motivo);
  return r.lector;
}

return { lectorDe, buscarLector };
})();

module.exports = {
  FORMAS_SIN_LEER,
  // si un comando puede correr un texto, y qué hay entre comillas (los frenos de escritura y de sesiones)
  ejecutaTexto, citados, posicionesFueraDeComillas,
  // lo que el freno de producción lee sin crecer con el cuadrado del largo del comando
  SHELL_ANTES, SHELL_DESPUES, textosEntreComillas, largoDeEspecificadorPrintf, sinBarrasFinales, sinBlancosDeLasPuntas,
  // las de siempre
  programasPorEntrada,
  sinHeredocs, segmentos, tokens, PREFIJOS, expandir, variablesDelComando, SIN_RESOLVER,
  heredocs, OPERADOR_HEREDOC,
  // las dos lecturas de los heredocs (S247e): el freno de producción juzga las dos cuando difieren
  heredocsPorOperador, heredocsLeidos, conLectura, lecturasCoinciden,
  // story 8.14
  lex, lexWords, splitWords, parseSimpleCommand, substitutions, decodeAnsiC, decodeAnsiC32, decodeAnsiCZsh, cutAtNul,
  expandWord, ExpansionBudget, EXPANSION_LIMIT, applyAssignments, commandVariables, changesShellOptions,
  patternIsLiteral, patternToLiteral, patternToRegExp, globClassEnd,
  // U1b: la lectura del comando entero, y los dos lectores que se juntaron acá (sus nombres viejos reenvían)
  leerComando, rutaCanonica, nombreDePrograma,
  fichasDePlataforma, fichas: fichasDePlataforma.fichas,
  lectoresDePlataforma, lectorDe: lectoresDePlataforma.lectorDe, buscarLector: lectoresDePlataforma.buscarLector,
};
