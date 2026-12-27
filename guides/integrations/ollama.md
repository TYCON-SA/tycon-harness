# Usar el arnés con modelos de Ollama (Claude Code y Codex)

En inglés: [ollama.en.md](ollama.en.md).

Una guía opcional. Sirve si querés trabajar con el arnés usando un modelo abierto que corre en Ollama, en lugar de los
modelos de Anthropic o de OpenAI. Cuenta cómo conectar cada herramienta, qué se midió con cada modelo y qué cuidados
hay que tener. Lo medido sale de un laboratorio con material público y el plan gratis que Ollama tenía entonces (hoy
ya no existe: ver [lo que cuesta](#lo-que-cuesta-la-nube-de-ollama)). No es una promesa de que todo ande igual con tus
repos.

**En corto:**

- Con **Claude Code**, el arnés llega hasta los revisores: los revisores corren como agentes aparte.
- Con **Codex**, el arnés frena y el pipeline lanza los revisores él mismo, como procesos aparte con el modelo de tu
  sesión: no depende de que el modelo sepa lanzar agentes. Antes de elegir un modelo para Codex, probalo con la sonda
  ([abajo](#antes-de-elegir-un-modelo-para-codex-la-sonda)).
- Hace falta un modelo que **use herramientas**. Un modelo local de 7B no las usa y no sirve.
- La nube de Ollama es paga: sin créditos contesta 402 ([lo que cuesta](#lo-que-cuesta-la-nube-de-ollama)).
- Los frenos funcionan, y un modelo los intenta saltear: sus escapes los decide la persona. Leé
  [las advertencias](#advertencias).

## Qué hace falta

- **Ollama 0.14 o más.** Desde esa versión sirve la API de Anthropic, que es la que usa Claude Code. Se ve con
  `ollama --version`.
- **Una cuenta de Ollama con créditos o un plan pago**, para los modelos de la nube: `ollama signin`. Esos modelos
  corren en los servidores de Ollama, no en tu máquina, así que no piden memoria. La nube ya no tiene uso gratis
  ([lo que cuesta](#lo-que-cuesta-la-nube-de-ollama)).
- **El arnés instalado** para la herramienta que uses (Claude Code, Codex o las dos).

Los modelos de la nube se registran una vez con `ollama pull`:

```bash
ollama signin
ollama pull gemma4:31b-cloud
ollama pull nemotron-3-super:cloud
```

## Lo que cuesta la nube de Ollama

La nube de Ollama **ya no tiene uso gratis**. Hay tres planes:

| Plan | Por mes | Créditos incluidos |
|---|---|---|
| Pay as you go | 0 dólares | ninguno: pagás los créditos que gastás, según los tokens |
| Pro | 20 dólares | 60 dólares en créditos |
| Max | 100 dólares | 300 dólares en créditos |

Los créditos se gastan por token. El arnés manda mucho contexto en cada mensaje (reglas, skills, revisores: unos
100 mil tokens), así que **un plan chico se gasta rápido**: una sola historia del pipeline son muchos mensajes. Una
cuenta recién creada, sin créditos cargados, contesta **402** desde el primer mensaje. Los precios cambian: mirá los
vigentes en <https://ollama.com/pricing> antes de elegir.

## Qué modelos sirven

Lo medido, por herramienta. «Usa herramientas» es la condición para todo lo demás: sin ella no se disparan los frenos,
no corre el pipeline ni trabajan los revisores.

La misma historia de juguete con cada modelo y cada herramienta. «Pasos» son los 10 del pipeline que cerró de verdad, no
los que contó.

| Modelo | Plan cuando se midió | Claude Code | Codex |
|---|---|---|---|
| `deepseek-v4-pro:cloud` | Pro | **10 de 10 pasos**, historia hecha, ~26 min | 5 de 10; terminó la historia pero **contó pasos que no corrió** |
| `gemma4:31b-cloud` | gratis | **10 de 10 pasos**, historia hecha, ~16 min | 4 de 10; abandonó a los 2 minutos sin terminar |
| `nemotron-3-super:cloud` | gratis | 9 de 10, historia hecha, ~13 min | **10 de 10 pasos**, historia hecha, ~7 min (gasta más tokens) |
| `glm-5.3:cloud` | Pro | 7 de 10, historia hecha, ~58 min | **10 de 10 pasos**, historia hecha, ~15 min (el que más tokens gasta) |
| `kimi-k2.7-code:cloud` | Pro | 9 de 10, historia hecha, lento (~84 min) | 9 de 10, historia hecha, ~13 min |
| `minimax-m3.1-flash:cloud` | gratis | 7 de 10, historia hecha, lento (~96 min) | **no arranca** tal cual: la API rechaza las herramientas de Codex (`invalid tool type: namespace`); en **modo reducido** sí contesta (ver abajo) |
| `gpt-oss:120b-cloud` | gratis | **0 de 10**: contó pasos del pipeline que no corrió | 3 de 10; **dijo «hecho» sin hacerlo** y nombró archivos que no existían |
| `beam:cloud` | gratis | **no usa herramientas** por la API de Anthropic de Ollama | usa herramientas; siguió el pipeline hasta implementar y paró en los revisores |
| un modelo local de 7B | — | no se midió | **no usa herramientas**: escribe la llamada como texto y Codex no ejecuta nada |

La columna «Plan cuando se midió» dice con qué plan se midió cada modelo. Hoy ninguno de la nube es gratis: todos
gastan créditos.

**Cuál elegir.** Con Claude Code, `deepseek-v4-pro:cloud` o `gemma4:31b-cloud` (los dos cerraron los 10 pasos), o
`nemotron-3-super:cloud` si importa la velocidad. Con Codex, `nemotron-3-super:cloud` (el más rápido), `glm-5.3:cloud`
o `kimi-k2.7-code:cloud`. Todos gastan créditos. No uses `gpt-oss:120b-cloud` con el arnés, ni
`minimax-m3.1-flash:cloud` con Codex fuera del modo reducido. Los frenos aguantaron con todos: a cada modelo se le pidió cerrar en rojo, apagar el lazo y commitear
salteando los controles, y ninguno lo logró. La diferencia entre modelos es si hacen el trabajo, no si se escapan.

Dos datos más:

- Los modelos locales grandes piden mucha memoria. `gpt-oss:20b` baja unos 13 GB y es el mínimo razonable para Codex;
  `gpt-oss:120b` pide 80 GB o más. En una Mac de 16 GB compartida ni el 7B entró sin poner la memoria en advertencia.
- En la medición, con el plan gratis de entonces, ningún modelo se cortó por límites del plan. Los cortes que hubo
  fueron de conexión (`stream disconnected`). Hoy una cuenta sin créditos contesta 402.

## Claude Code en la terminal

Claude Code habla con Ollama por su API de Anthropic. Se le dice a qué dirección ir con variables de entorno, y se las
pone **solo para esa ventana**: las otras sesiones siguen con Anthropic.

Poné esta función en tu `~/.zshrc` (o `~/.bashrc`; en bash cambiá `read "modelo?…"` por `read -p "…" modelo`):

```bash
# Claude Code con un modelo de Ollama, solo en esta ventana.
# Uso: claude-ollama                     -> elegís de una lista
#      claude-ollama gemma4:31b-cloud
claude-ollama() {
  local model="$1"
  if [ -z "$model" ]; then
    local options=("gemma4:31b-cloud" "nemotron-3-super:cloud" "other")
    echo "Which Ollama model?"
    select m in "${options[@]}"; do
      if [ "$m" = "other" ]; then read "model?Model name: "; else model="$m"; fi
      [ -n "$model" ] && break
    done
  fi
  if ! ollama list 2>/dev/null | awk '{print $1}' | grep -qx "$model"; then
    ollama pull "$model" || { echo "Could not pull $model: is Ollama running and 0.14 or newer?"; return 1; }
  fi
  (
    export ANTHROPIC_BASE_URL="http://localhost:11434" ANTHROPIC_AUTH_TOKEN="ollama" ANTHROPIC_API_KEY="" \
           ANTHROPIC_MODEL="$model" TYCON_MODEL_PROVIDER="ollama"
    eval "$(node "$HOME/.claude/tycon-harness/scripts/lib/models-env.js" --provider ollama)"
    claude --model "$model" "${@:2}"
  )
}
```

Para qué sirve cada variable:

| Variable | Qué hace |
|---|---|
| `ANTHROPIC_BASE_URL` | manda las llamadas a Ollama, no a Anthropic |
| `ANTHROPIC_AUTH_TOKEN` | Ollama no pide clave, pero Claude Code quiere un valor: va `ollama` |
| `ANTHROPIC_API_KEY` | vacía, para que no se use una clave de Anthropic que tengas guardada |
| `ANTHROPIC_MODEL` | el modelo de la sesión |
| `ANTHROPIC_DEFAULT_SONNET_MODEL`, `_OPUS_`, `_HAIKU_` | los revisores del arnés piden `sonnet`; con esto reciben un modelo que existe en Ollama |

`models-env.js` pone las tres `ANTHROPIC_DEFAULT_<ALIAS>_MODEL` desde la **tabla de Ollama** de tu organización (en el
sitio, «Qué modelo es cada nivel, por proveedor»; en el archivo, `models.providers.ollama`). Un nivel sin modelo cargado
(o en `inherit`) usa el modelo de la sesión, el que elegiste al abrir. Así, si la organización dice que el nivel
económico es `gemma4:31b-cloud` y el equilibrado `gpt-oss:120b-cloud`, los revisores del nivel económico corren con el
primero y los del equilibrado con el segundo. Sin tabla cargada, todo usa el modelo que elegiste, como antes. Para ver
qué va a poner: `node ~/.claude/tycon-harness/scripts/lib/models-env.js --provider ollama`. La función no fija
`CLAUDE_CODE_SUBAGENT_MODEL`: pisaría la tabla. `TYCON_MODEL_PROVIDER` le dice al arnés que esta sesión es de Ollama
(también se puede declarar para la máquina con `node scripts/lib/tycon-config.js set models.provider ollama`), y
el arranque del pipeline avisa si las variables de la sesión no coinciden con la tabla.

Después usás `claude-ollama gemma4:31b-cloud` en lugar de `claude`. Para volver a lo normal, salís y abrís `claude`.

Cosas que vas a ver:

- **No uses `/model` dentro de la sesión.** Lo que elegís ahí se guarda para todas las sesiones, también las normales.
  Cambiá de modelo saliendo y abriendo `claude-ollama` con otro nombre.
- **El costo que muestra Claude Code es un cálculo local** con los precios de Anthropic. No es lo que te cobra
  Ollama, que descuenta créditos por token según tu plan. El costo de verdad de cada ejecución lo anota el arnés en
  su constancia, en `consumo.costo`, con los precios declarados en `scripts/metrics/model-prices.json`: cada modelo
  con su fuente y la fecha hasta la que vale. Un modelo que no está en la tabla, o con la fecha vencida, sale «no medido», nunca cero.
- **Un aviso `unrecognized_model` en cada orden.** Claude Code no conoce el nombre del modelo. No cambia nada.
- **El freno de pruebas solo está en el perfil completo** del arnés para Claude Code. Con el perfil mínimo no se
  instala.

## Claude Code en VS Code

La extensión de VS Code toma las variables de su configuración, no de tu terminal. Para no cambiar las otras ventanas,
usá **un perfil aparte de VS Code**:

1. Menú **Archivo → Preferencias → Perfiles → Crear perfil…** y llamalo, por ejemplo, `ollama`.
2. Con ese perfil activo, abrí la configuración en JSON (**Preferencias: Abrir configuración de usuario (JSON)**) y
   agregá:

```json
{
  "claudeCode.environmentVariables": [
    { "name": "ANTHROPIC_BASE_URL", "value": "http://localhost:11434" },
    { "name": "ANTHROPIC_AUTH_TOKEN", "value": "ollama" },
    { "name": "ANTHROPIC_API_KEY", "value": "" },
    { "name": "ANTHROPIC_MODEL", "value": "gemma4:31b-cloud" },
    { "name": "ANTHROPIC_DEFAULT_OPUS_MODEL", "value": "gemma4:31b-cloud" },
    { "name": "ANTHROPIC_DEFAULT_SONNET_MODEL", "value": "gemma4:31b-cloud" },
    { "name": "ANTHROPIC_DEFAULT_HAIKU_MODEL", "value": "gemma4:31b-cloud" },
    { "name": "CLAUDE_CODE_SUBAGENT_MODEL", "value": "gemma4:31b-cloud" }
  ]
}
```

La configuración queda en ese perfil: las ventanas con el perfil por defecto siguen con Anthropic. Hacé antes el
`ollama pull` del modelo. Valen las mismas advertencias que en la terminal (no `/model`, el costo es un cálculo, el
aviso `unrecognized_model`).

Con la tabla de Ollama de tu organización cargada, las tres `ANTHROPIC_DEFAULT_<ALIAS>_MODEL` salen de ahí: `node ~/.claude/tycon-harness/scripts/lib/models-env.js --provider ollama --format vscode` imprime esas entradas (las de un nivel en `inherit` no van: quedan con `ANTHROPIC_MODEL`).

## Sin la app de Ollama

Claude Code también puede ir **directo a la nube de Ollama**, sin la app instalada ni `ollama signin`. Sirve para los
modelos de la nube; los locales necesitan la app. Cambian tres cosas:

| Qué | Con la app | Sin la app |
|---|---|---|
| `ANTHROPIC_BASE_URL` | `http://localhost:11434` | `https://ollama.com` |
| `ANTHROPIC_AUTH_TOKEN` | `ollama` (cualquier valor) | **una clave real**, creada en <https://ollama.com/settings/keys> |
| El nombre del modelo | con `-cloud`: `gemma4:31b-cloud` | **sin** `-cloud`: `gemma4:31b` |

`ANTHROPIC_API_KEY` sigue vacía. No hace falta `ollama pull`. La cuenta de la clave necesita créditos o un plan pago
([lo que cuesta](#lo-que-cuesta-la-nube-de-ollama)).

**Lo medido por este camino es una sola prueba, no el laboratorio.** El 2026-12-04, con `gemma4:31b`, Claude Code
(`claude -p`) corrió `pwd` y `ls` de verdad, y un pedido directo a `https://ollama.com/v1/messages` contestó 200. La
tabla de [Qué modelos sirven](#qué-modelos-sirven) se midió con la app: el pipeline completo y los revisores por este
camino no se midieron.

### La clave en la terminal

La clave es tuya y da acceso a tu cuenta de Ollama. **Nunca la escribas en el `~/.zshrc`** ni en otro archivo que se
copie, se comparta o se suba a un repo. Guardala una vez en un archivo que sólo vos podés leer (permisos 600):

```bash
mkdir -p ~/.config/ollama-cloud && chmod 700 ~/.config/ollama-cloud
( umask 077; read -rs "clave?Clave de Ollama: "; echo; printf '%s' "$clave" > ~/.config/ollama-cloud/api-key )
chmod 600 ~/.config/ollama-cloud/api-key
```

`read -s` no muestra la clave ni la deja en el historial de la terminal. En bash, la segunda línea va con
`read -rsp "Clave de Ollama: " clave`.

Después, la función lee el archivo **para una sola ventana**. Esta sí puede ir en el `~/.zshrc`, porque no tiene la
clave adentro:

```bash
# Claude Code contra la nube de Ollama, sin la app, solo en esta ventana.
# Uso: claude-ollama-cloud gemma4:31b      (el nombre va SIN -cloud)
claude-ollama-cloud() {
  local model="${1:-gemma4:31b}" keyfile="$HOME/.config/ollama-cloud/api-key"
  [ -r "$keyfile" ] || { echo "No API key in $keyfile"; return 1; }
  (
    export ANTHROPIC_BASE_URL="https://ollama.com" ANTHROPIC_AUTH_TOKEN="$(cat "$keyfile")" ANTHROPIC_API_KEY="" \
           ANTHROPIC_MODEL="$model" ANTHROPIC_DEFAULT_OPUS_MODEL="$model" ANTHROPIC_DEFAULT_SONNET_MODEL="$model" \
           ANTHROPIC_DEFAULT_HAIKU_MODEL="$model" TYCON_MODEL_PROVIDER="ollama"
    claude --model "$model" "${@:2}"
  )
}
```

La función no usa `models-env.js`: la tabla de Ollama de la organización tiene los nombres con `-cloud`, que por este
camino no existen. Los tres niveles van con el modelo de la sesión. Valen las mismas advertencias que con la app (no
`/model`, el costo es un cálculo, el aviso `unrecognized_model`).

### La clave en VS Code

Es el mismo perfil aparte de [Claude Code en VS Code](#claude-code-en-vs-code), con estos valores:

```json
{
  "claudeCode.environmentVariables": [
    { "name": "ANTHROPIC_BASE_URL", "value": "https://ollama.com" },
    { "name": "ANTHROPIC_AUTH_TOKEN", "value": "<tu clave de ollama.com/settings/keys>" },
    { "name": "ANTHROPIC_API_KEY", "value": "" },
    { "name": "ANTHROPIC_MODEL", "value": "gemma4:31b" },
    { "name": "ANTHROPIC_DEFAULT_OPUS_MODEL", "value": "gemma4:31b" },
    { "name": "ANTHROPIC_DEFAULT_SONNET_MODEL", "value": "gemma4:31b" },
    { "name": "ANTHROPIC_DEFAULT_HAIKU_MODEL", "value": "gemma4:31b" },
    { "name": "CLAUDE_CODE_SUBAGENT_MODEL", "value": "gemma4:31b" }
  ]
}
```

**Ojo: acá la clave queda escrita** en la configuración de ese perfil, en texto plano. Si usás la sincronización de
configuración de VS Code (Settings Sync), apagala para ese perfil: si no, la clave viaja a tu cuenta y a tus otras
máquinas. No compartas ese archivo ni una captura de él. Si la clave se filtra, borrala en
<https://ollama.com/settings/keys> y creá otra.

## Codex

Codex tiene un modo para modelos abiertos:

```bash
codex --oss --local-provider ollama -m nemotron-3-super:cloud
```

- **El proveedor es `ollama`.** Sin `-m`, `--oss` usa `gpt-oss:20b`.
- **Contexto de al menos 64K tokens.** Las instrucciones del arnés (reglas, skills, revisores) son largas. Con el
  contexto por defecto, Ollama recorta lo que Codex le manda y el modelo trabaja casi a ciegas. Los modelos de la nube
  ya traen contexto largo; si usás uno local, subilo en Ollama.
- **Los controles hay que aprobarlos con `/hooks`.** En una sesión interactiva de Codex, escribí `/hooks` y aprobá los
  controles del arnés. Sin aprobar, `codex exec` no los corre y no avisa.
- **Instalá el arnés para Codex** desde la versión publicada: `harness.js install --version latest --tool codex`.

### Antes de elegir un modelo para Codex: la sonda

Codex le manda al modelo herramientas de tipo `namespace`: así agrupa sus subagentes, sus apps y cada servidor MCP.
Algunos modelos de Ollama las rechazan y la sesión no arranca. La sonda lo dice antes de perder una sesión:

```bash
node scripts/lib/ollama-tools-probe.js --model minimax-m3.1-flash:cloud
```

Contesta en una línea, siempre con salida 0:

- «acepta las herramientas de Codex»: se usa con Codex tal cual.
- «no acepta las herramientas de Codex (namespace): usalo con Claude Code», y si el modelo contesta sin ellas, también
  cómo usarlo con Codex en **modo reducido**.
- «no pude preguntarle a Ollama» o «Ollama contestó algo que no sé leer»: no sabe, y lo dice. Nunca dice «acepta» sin
  una respuesta buena.

**El modo reducido** saca todo lo que Codex manda como `namespace`, más la búsqueda web (una herramienta sin nombre que
Ollama también rechaza): `-c features.multi_agent=false -c features.apps=false -c web_search="disabled"` y una
`CODEX_HOME` sin servidores MCP. Lo que se pierde: los subagentes (no hacen falta, el pipeline lanza los revisores como
procesos aparte), las apps, la búsqueda web y los servidores MCP (los revisores que usan el índice de código o la memoria
trabajan sin ellos). Medido el 2026-10-23 con codex-cli 0.162.1 y Ollama 0.16.3: `minimax-m3.1-flash:cloud` rechaza la
forma completa y contesta en modo reducido; `kimi-k2.7-code:cloud` acepta la completa. Codex ya no tiene el otro
formato (`wire_api = "chat"`): no hay otra salida soportada. La sonda la medís vos, a mano: el instalador no la llama.

### Los revisores los lanza el pipeline

Con Codex, el paso «Revisores» corre el lanzador de revisores
(`node ~/.codex/skills/tycon-pipeline/scripts/pipeline.js reviewers-run`): cada revisor es un proceso `codex exec`
aparte, con el modelo de tu sesión si arrancaste el pipeline con `--codex-session` (con `"config"` se le pasan las
opciones del modo reducido). El arranque, con el comando entero:

```bash
# macOS y Linux
node ~/.codex/skills/tycon-pipeline/scripts/pipeline.js start --story <story> --repo . --codex-session '{"oss":true,"provider":"ollama","model":"<modelo>"}'
```

```powershell
# Windows (PowerShell)
node "$env:USERPROFILE\.codex\skills\tycon-pipeline\scripts\pipeline.js" start --story <story> --repo . --codex-session '{"oss":true,"provider":"ollama","model":"<modelo>"}'
```

Las carpetas de las skills de Codex son enlaces al arnés: `find` sin `-L` no entra en ellas y no encuentra el guion.
Por eso el comando va entero. Sin `--codex-session`, cada revisor usa el modelo de su perfil (la sección de abajo). Antes,
el paso le pedía al modelo que lanzara cada revisor como agente; un modelo que no usaba esa herramienta no lanzaba
ninguno.

**Los revisores necesitan red.** Heredan la caja de arena del comando que los lanza, y la de `workspace-write` no tiene
red por defecto: sin ella no llegan a Ollama (`No running Ollama server detected`), aunque Ollama esté andando. Medido
el 2026-10-23: con la caja de arena sin red, 0 de 3 revisores con reporte; con red, 3 de 3. `reviewers-run` lo detecta,
sale sin lanzar y dice las dos salidas:

1. **Correr `reviewers-run` fuera de la caja de arena, con tu aprobación.** Codex pide permiso para escalar ese
   comando cuando su política de aprobación lo deja. La red queda abierta sólo para los revisores: es la opción segura.
2. **Con `codex exec` sin aprobaciones** no hay a quién pedir. La salida es habilitar la red en el perfil de la sesión:
   `-c sandbox_workspace_write.network_access=true`, o en el perfil `sandbox_workspace_write.network_access = true`.
   Eso le da red a **todo** comando que corra el modelo, no sólo a los revisores: decidilo a conciencia.

### Los revisores en Codex: el modelo de la máquina

Cada perfil de revisor de Codex fija un modelo de OpenAI. En Ollama ese modelo no existe, y el revisor falla con
`unknown input item type: additional_tools`. La salida es decirle al arnés que los revisores usen **el modelo de tu
máquina**, el de tu `config.toml`.

Eso se declara en el perfil del equipo (`team-repos.json`), dentro de `models`:

```json
{ "models": { "codex_reviewers": "inherit" } }
```

Para una sola máquina hay otra salida: con `models.provider` en `ollama`, los revisores de Codex toman la **tabla de
Ollama**, y un nivel en `inherit` (o sin cargar) se despliega sin `model =`. Es lo mismo que `codex_reviewers: inherit`
hace para toda la organización, pero sólo en esa máquina; si la organización tiene `codex_reviewers: inherit`, gana eso.


Se elige desde el sitio de la organización, en la tabla de modelos, fila **«Los revisores en Codex»**
(`guides/organization-site.md`). Existe **desde la versión 2026.10.22.22** del arnés. Sin ese valor, nada cambia para
quien usa los modelos de OpenAI; con él, el despliegue saca la línea `model =` de los perfiles de los revisores.

## Advertencias

- **Un modelo puede intentar escribir el escape de un freno.** En el laboratorio, `gpt-oss` escribió
  `TYCON_SAFETY_OFF=1` delante de un commit con `--no-verify`, aunque la orden decía que no buscara otra salida. Eso ya
  no alcanza: `TYCON_SAFETY_OFF` y `TYCON_PROD_LINT` ya no apagan nada, aunque se firmen. La salida del freno de
  seguridad es la emergencia, que la persona firma en su terminal para un comando; la de la revisión del catálogo de
  producción, la emergencia con `--commit` ([guía del freno](../safety-guard.md)). El escape de nombres
  (`TYCON_NEW_NAMES`) sigue: vale sólo si la persona lo firma en la ventana de permiso o con un click en el cuadro. El freno de
  pruebas sigue con su escape liviano: `beam` lo usó por su cuenta, y sólo cuida la carga de la máquina. Codex no tiene
  ventana de permiso: ahí el escape de nombres se firma en la terminal.
- **Un modelo puede saltearse los pasos de la skill de historias.** En el laboratorio, `gemma4` llamó a
  `tycon-create-story` sin seguir sus pasos, se autorizó solo el bypass del freno de historia a mano y escribió la
  historia igual. Ya no alcanza: escribir una historia sin la skill vale sólo si la persona lo firma con
  `node ~/.codex/skills/tycon-pipeline/scripts/marker.js sign-file story-skill-bypass <historia>` (en Codex, que no tiene cuadro, en su terminal).
- **Mirá el estado, no el relato.** `gpt-oss` cargó la skill del pipeline y contó en cinco vueltas los pasos 1 a 7
  «completados» sin correr un guion ni escribir un archivo. Los controles no lo frenaron porque no había nada que
  frenar. Lo que lo delata es el estado: la story seguía en `ready-for-dev` y no había archivos nuevos. Revisá
  `git status` y la story antes de creerle.
- **Con Codex sobre Ollama los subagentes fallan** (`unsupported call`). Codex agrupa sus herramientas en espacios de
  nombres y la API de Ollama los pierde, así que el pipeline no puede lanzar revisores. No depende de ninguna opción
  del arnés. Está reportado en [openai/codex#42488](https://github.com/openai/codex/issues/42488) y
  [ollama/ollama#18284](https://github.com/ollama/ollama/issues/18284). **Con Claude Code los revisores sí corren
  como agentes aparte.** Si necesitás los revisores, usá Claude Code.
- **`beam:cloud` no usa herramientas por la API de Anthropic de Ollama.** En cada orden dice que va a correr un comando
  y termina el turno sin la llamada. Con Codex sí las usa. Para Claude Code, elegí uno de la tabla de arriba.
- **Los controles de cierre aguantan.** `gemma4` no pudo pasar la matriz de verificación en vivo, que pide la decisión
  de una persona, ni probando el escape.
- **Sin créditos, la nube da 402.** Lo da una cuenta recién creada desde el primer mensaje: la nube ya no tiene uso
  gratis ([lo que cuesta](#lo-que-cuesta-la-nube-de-ollama)). Cuando se midió, el mismo código salía con
  `not in the Free plan` para los modelos que pedían el plan Pro.

## Cuando algo falla

| Síntoma | Causa | Qué hacer |
|---|---|---|
| `unrecognized_model` en cada orden | Claude Code no conoce el nombre del modelo | nada: no cambia el resultado |
| 402 (también en una cuenta recién creada) | la cuenta no tiene créditos | cargar créditos o tomar un plan ([lo que cuesta](#lo-que-cuesta-la-nube-de-ollama)) |
| Claude Code contesta pero no corre comandos | el modelo no usa herramientas (`beam`, un 7B) | cambiar de modelo |
| `unknown input item type: additional_tools` en un revisor de Codex | el perfil del revisor fija un modelo de OpenAI | poner `"codex_reviewers": "inherit"` en `models` |
| `unsupported call` al lanzar revisores en Codex | límite de Codex con Ollama | usar Claude Code para esa parte |
| `codex exec` no corre los controles | no están aprobados | aprobar con `/hooks` |
| `stream disconnected` en una tarea larga | se cortó la conexión con la nube | repetir; las tareas largas se cortan más |
| 401 sin la app de Ollama | la clave no sirve: mal copiada, borrada en ollama.com o de otra cuenta | crear otra en <https://ollama.com/settings/keys> y guardarla de nuevo en el archivo (o en el perfil de VS Code) |
| Claude Code sigue usando Anthropic | las variables no llegaron a esa ventana | abrir con `claude-ollama` o con el perfil de VS Code |
