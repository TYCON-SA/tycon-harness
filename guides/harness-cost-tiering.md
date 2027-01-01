# harness-cost-tiering — patrón "executor + advisor on-demand" en el arnés

En inglés: [harness-cost-tiering.en.md](harness-cost-tiering.en.md).

**Cómo se traduce cada nivel.** El arnés tiene cuatro niveles de modelo: económico, equilibrado, potente y máximo (en la
configuración, `economy`, `balanced`, `strong` y `max`). En Claude Code son los apodos `haiku`, `sonnet`, `opus` y
`fable`, los de la cabecera `model:` de cada revisor; en Codex, el modelo de la tabla de OpenAI de la organización o, sin
tabla, el de las equivalencias del arnés; con Ollama, el de la tabla de Ollama, que llega por las variables que imprime
`scripts/lib/models-env.js`; en Cursor, el «Auto» del dev, porque el arnés todavía no le pide modelo.

**Goal**: bajar el costo del pipeline del arnés sin perder calidad de findings, aplicando el patrón Anthropic *Advisor Strategy* — el executor barato (nivel económico o equilibrado) corre la inspección mecánica, el advisor caro (nivel potente) entra solo en juicio sintético.

Disparado por la slide *Advisor Strategy — Give agents a cost-effective intelligence boost* (2026-05-27). Adaptado al arnés: en vez de un único API request server-side con tool entry, distribuimos el patrón en capas independientes del harness (4 movimientos a la fecha).

---

## 4 movimientos implementados

### Movimiento 1 — Cost tier por advisor (frontmatter) — **path conservador: nivel equilibrado**

Cada agent `tycon-*.md` declara su nivel en el campo `model:` del frontmatter (con el apodo de Claude Code; ver «Cómo se traduce cada nivel»):
- **económico** — grep + parse + checks binarios (sin juicio sintético).
- **equilibrado** — razonamiento intermedio (default actual de los 3 deterministas tras la decisión 2026-05-27).
- **potente** — judgment sintético, cross-file synthesis, security trade-offs.

**Decisión 2026-05-27** (conservadora — equilibrado en lugar de económico):

- `tycon-ac-coverage-checker` — bajado de potente → equilibrado (downgrade moderado, conserva juicio en casos edge "AC dice X pero código hace Y similar").
- `tycon-feature-wiring-checker` — **sin cambio** (sigue en equilibrado, donde ya estaba).
- `tycon-deferral-tracker` — **sin cambio** (sigue en equilibrado, donde ya estaba).

**Por qué equilibrado y no económico**: aunque los 3 advisors son técnicamente deterministas (grep + parse + checks binarios → tier `lean` en `pipeline.js ADVISOR_COST_TIER`), se mantiene el equilibrado como default por:
- Riesgo de false negatives en casos edge (el equilibrado capta matices que el económico puede perder).
- Margen de seguridad amplio mientras se valida el patrón.
- Costo cuasi-nulo de mantener el equilibrado (los 3 advisors son una parte chica del consumo total del pipeline).

**El económico queda disponible como opt-in** vía `pipeline.js advisors --cost-tier lean` (Movimiento 2). Cualquier dev que quiera experimentar con la velocidad del económico puede activarlo sin modificar el frontmatter.

**NO modificados** (judgment sintético, donde el equilibrado o el potente son el nivel correcto):
- `tycon-story-validator` — juzga si la evidencia es real o hand-wavy.
- `tycon-e2e-realness-checker` — juzga si un spec Playwright ejerce el flujo real o stubbea.
- ~~`tycon-sibling-pattern-reviewer`~~ → **bajado a equilibrado el 2026-06-11** (recorte
  auditoría de costo del pipeline: 2× potente ≈ 200K tokens por story de backend para confirmar anclas que
  VAL-C8 ya resuelve; el potente queda como excepción explícita para stories sin patrón
  hermano — ver el agent .md).
- `tycon-dod-runtime-checker` — corre bash + interpreta runtime output.
- `tycon-plugin-security-basics` — security-critical, false negatives son caros.
- `tycon-spec-first-checker` — scope creep detection requiere synthesis spec ↔ código.

**Reversible**: revertir el campo `model:` del frontmatter del advisor afectado.

**Tradeoff aceptado**: pierde el ahorro de velocidad del económico (~10-15s vs ~30-60s por advisor). En un pipeline completo, ~60-120s más lento que la opción agresiva con el económico.

---

### Movimiento 2 — `pipeline.js advisors --cost-tier lean` (opt-in)

El script mecánico que decide el set de advisors del Step 5 (`~/.claude/agent-skills/skills/tycon-pipeline/scripts/pipeline.js`) ahora soporta un flag opt-in:

```bash
node pipeline.js advisors --repo <r> --story <s> --files ... [--cost-tier lean|standard|deep]
```

O via env var: `TYCON_PIPELINE_COST_TIER=lean`.

**Default (`standard` o sin flag)**: output **idéntico** al previo. Cero regresión.

**`--cost-tier lean`**: el output agrega 2 campos:
- `model_hints: { advisor_name: "haiku" }` — solo para advisors `tier: lean` (el apodo del nivel económico en Claude Code).
- `cost_tier: "lean"` — eco del tier.

```jsonc
{
  "base": [...],
  "completitud": [...],
  "all": [...],
  "required_count": 6,
  "model_hints": { "tycon-ac-coverage-checker": "haiku" },
  "cost_tier": "lean"
}
```

**Estado del wiring (actualizado 2026-06-11, con la auditoría de costo del pipeline)**: el modo `--cost-tier lean`
(nivel económico para los lean) sigue siendo opt-in. PERO desde 2026-06-11 hay DOS mecanismos de costo
**cableados por default** — esa auditoría midió que tener esto "documentado pero no
cableado" desde 2026-05-27 costó ~7 spawns del nivel potente + 7 spawns lean evitables en un solo run:

1. **`reloop_model_hints` mandatorios**: TODA invocación de `pipeline.js advisors`/`smart-reloop`
   con `--iter N>1` emite hints `deep → sonnet` (del potente al equilibrado), y el paso «Revisores» (en todas sus vueltas) instruye al orquestador a
   **pasarlos como `model:` al `Agent()`** (única excepción: el delta toca specs).
2. **MECH-2 — descuento automático**: `advisors`/`smart-reloop` corren mech-check inline y
   descuentan del set/`expected[]` a `deferral-tracker` y `ac-coverage` — **solo en re-loops
   (iter≥2)** y con mech-check limpio de su familia; en la primera iteración ambos corren siempre (su juicio
   LLM per-item/engram no es mecanizable). `feature-wiring` nunca se descuenta (mech solo
   cubre WIRING-C1). Story ilegible (ambiguo MECH) → cero descuentos.

**`--cost-tier deep`**: escape hatch — todos los advisors se sugieren en el nivel potente. Útil para auditorías paranoicas pre-demo cliente.

**Reversible**: borrar el bloque `ADVISOR_COST_TIER` + `modelHintsForSet` de `pipeline.js`. Como el campo es aditivo y default sin flag no lo emite, no hay callers a romper.

---

### Movimiento 3 — script demo executor + advisor (retirado)

El experimento se retiró del arnés porque nadie lo llamaba. Demostraba el patrón end-to-end:

1. **Executor** (nivel económico: `claude -p --model haiku --effort low`) — recibe story + diff summary, devuelve `{ findings_lean, escalations }`.
2. **Advisor** (nivel potente: `claude -p --model opus --effort high`) — entra solo si hay `escalations`, devuelve verdicts cortos.
3. Las dos llamadas piden salida estructurada (`--output-format json --json-schema`) y corren sin el entorno del dev (`--safe-mode --tools ""`).
4. Reporte consolidado en stdout con `elapsed` (executor_ms, advisor_ms, total_ms), `usage` y `cost_usd` por llamada; el progreso va a stderr.

Sin API key separada — usa la suscripción del dev (mismo patrón que `instinct-observer.js`).

**No es MCP porque**: agregar un MCP server más al arnés suma superficie de fallo (engram, codegraph, telegram y la herramienta de horas ya están). Antes de wrappear como MCP, validamos el patrón con un script.

---

### Movimiento 4 — Effort hint por complejidad de story (extensión PIPE-C8, 2026-07-11)

**Problema**: el dev elige el reasoning effort de la sesión (low/medium/high/xhigh/max) a ojo,
una vez, y no lo recalibra por story. Resultado típico: o corre TODO en xhigh "por las dudas"
(el mismo patrón estructural que esa auditoría llamó "el sistema degrada al camino más caro"
— allí medido en model-hints de advisors no cableados, acá aplicado al effort de sesión), o
corre una story pesada en `medium` y paga el re-loop completo del Step 5.

**Qué se hizo**: **cero código nuevo**. `pipeline.js model-hint` (PIPE-C8, 2026-07-06) ya computa
mecánicamente `risk` (LOW/NORMAL vía risk-class) + `heavy` (risk NORMAL + ≥2 de 6 señales pesadas:
superficie >12 archivos, ≥10 ACs, código nuevo amplio, multi-tanda, migración+código, scope
firmado). El orquestador mapea ese MISMO output a un effort sugerido y lo anuncia en la misma
línea advisory del model hint (paso «Arranque», preflight) — con regla anti-ruido: en banda NORMAL común
el effort sugerido (`high`) se CALLA — es el default de facto de Claude Code, y la mecánica
(silencio en NORMAL) es la misma bajo Codex aunque su default de effort difiera (asimetría
declarada); en LOW/heavy se
emite siempre, incluso solo-effort si el modelo ya matchea (la fuente canónica de la mecánica
del anuncio es `step-01-start.md` §PIPE-C8):

| Banda (`model_hint`) | Modelo sugerido | Effort sugerido |
|---|---|---|
| LOW | equilibrado (potente ok) | `medium` (`low` ok si es casi-mecánica) |
| NORMAL común | potente | `high` ← **default de facto del pipeline** |
| NORMAL + heavy | potente (máximo sólo si la organización lo declara en `session.heavy`) | `xhigh` (el anuncio ya advierte el costo) |
| — | — | `max`: **NUNCA automático** — decisión explícita del dev (debugging gnarly, arquitectura ambigua) |

**Por qué advisory y no auto**: la metadata de la story es un proxy débil de dificultad de
razonamiento — el rename de 20 archivos es "grande" pero mecánico; el algoritmo gnarly cabe en
1 archivo. El hint informa, el dev decide, el override no se re-discute. Si con el uso el hint
pifia seguido → recalibrar señales/umbrales en `computeModelHint` (`pipeline.js`), NO agregar
un scorer paralelo.

**Alcance**: sugiere el effort de la SESIÓN (Steps 2–4 corren inline). Los advisors del Step 5
mantienen su tiering propio (Movimientos 1–2 + `reloop_model_hints`) — este movimiento no los toca.

**Reversible**: borrar la sub-sección "Effort hint" de `step-01-start.md` §PIPE-C8 + la
extensión en SKILL.md H.iii. Sin código que revertir.

---

## De dónde sale cada modelo, y cómo lo cambia una organización

Los valores de la tabla son niveles; en `team-repos.json` se escriben con su nombre de configuración (`economy`,
`balanced`, `strong`, `max`) o con el apodo de Claude Code, y valen igual.

**Los valores de hoy viven en un solo lugar**: `skills/tycon-pipeline/scripts/lib/models.js` (`DEFAULTS` y `TIERS`).
El `model:` de cada `agents/*.md`, el `MODEL` de `adversarial-verify.workflow.js` y el valor por defecto de
`build/generate.js` son copias que verifica una prueba (`models.test.js`, T1). Sin configuración, nadie nota nada.

| Trabajo | Valor de hoy | Clave en `team-repos.json → models` |
|---|---|---|
| Revisores (todos / uno por uno) | equilibrado (y `tycon-spec-first-checker` en potente; un revisor de la capa, el `model:` de su `.md`) | `reviewers` / `reviewer: { "<revisor>": … }` |
| Vueltas siguientes de revisores (un tope) | equilibrado | `reviewers_reloop` |
| Revisión a fondo (común / story pesada) | equilibrado / potente | `adversarial.model` / `adversarial.heavy` |
| El revisor de historias, antes de programar (una pasada, sólo en historias de riesgo normal) | equilibrado | `adversarial.story` — antes de declararla, subir `requires.harness` del perfil a la versión que la trae: el lector anterior rechaza el archivo entero |
| Ayudantes sueltos de búsqueda (SPAWN-1) | económico | `helpers` |
| Sugerencia de la sesión (liviana / común / pesada) | equilibrado / potente / potente (el arnés no sugiere el máximo solo: la organización lo elige en `session.heavy`) | `session.low` / `session.normal` / `session.heavy` |

**Quién paga decide quién manda**: con `mandatory_ceiling: true` y un `ceiling` (paga la organización), nada pasa el
techo —un pedido del dev, un valor de la organización o uno de hoy se baja al techo y se avisa una vez por corrida,
sin frenar—; el dev puede bajar. Sin techo (paga cada dev), los valores son sugerencias: el dev los cambia para arriba
o para abajo en su corrida con `marker.js set-models <trabajo>=<modelo>` (o las banderas de siempre: `--cost-tier`,
`--deep-review-opus`, `--deep-review-fable`). El modelo de la sesión nunca se fija: `start --session-model` sólo avisa
si pasa el techo.

**Dónde se ve**: `advisors`/`smart-reloop` dan `reviewer_models` (un modelo por revisor, con su origen y, en las
vueltas siguientes, `first_round`) en lugar de `model_hints`/`reloop_model_hints`; `deep-review-gate` da el `model`
con su `model_reason`; `start` da `models.helpers` y `model_hint.session_check`. Un `team-repos.json` que no se puede
leer, o un error dentro de `models`, deja los valores de hoy y lo dice (`models_problem`): nunca es «sin techo» callado
y nunca frena.

**En Codex**: el modelo de un revisor vive en su `.toml`; el despliegue escribe ahí el modelo resuelto de la
organización (primera vuelta, con techo) y la paridad lo compara con la misma resolución. El pedido por corrida y las
vueltas siguientes no aplican a los revisores de Codex (`codex_note`). Un modelo sin equivalente en
`build/equivalences.json` usa el modelo por defecto de Codex (sin `-m`, sin línea `model =`) y se dice.

**Cambiar `models` sólo por la sección validada de la configuración de la organización** (cuando exista: llega con
la pestaña Configuración del sitio, `org-config.js`). Un archivo editado a mano se salta la validación; aun así, un error dentro de `models` sólo apaga `models`
(no deja a las máquinas sin la capa del equipo). Antes de declararla, la organización sube `requires.harness` del
perfil a la versión que trae este lector: una máquina con el lector anterior rechaza el archivo entero.

## El nivel y el esfuerzo de cada paso del modo de trabajo

> Apagada hasta la fecha del grupo del repo (`modes-launch.js`): sin un modo registrado para la rama, todo lo de arriba
> sigue igual y ningún lanzamiento lleva esfuerzo.

Cada paso de un modo de trabajo trae un nivel (`economy` a `max`) y un esfuerzo (`low` a `max`). En una ejecución
con modo, cada agente que lanza el arnés pide los de su paso (`skills/tycon-pipeline/scripts/lib/step-runners.js`):

| Paso | Quién lo hace | Nivel y esfuerzo |
|---|---|---|
| Arranque, Correr las pruebas, Preparar el pull request | la máquina | no usa modelo |
| Aprobar el plan | una persona, o la revisión automática | sin selector |
| Validar la historia, Revisar el plan, Revisores, Revisión a fondo | agentes del arnés | los del paso |
| Armar el plan, Implementar, Probar en vivo | la sesión del dev | lo fija el dev en su sesión |

- **El orden**: el pedido de la ejecución (`marker.js set-models`, las banderas de siempre) gana; después la excepción
  del revisor (`models.reviewer[<revisor>]` de la organización, y el revisor de alcance en potente); después el nivel
  del paso. El nivel del modo reemplaza a `reviewers`, `reviewers_reloop`, `adversarial.model`/`heavy` y
  `adversarial.story` de la organización, y al tamaño de la ejecución.
- **El máximo lo pide el dev**: un paso en esfuerzo `max` corre en `high` hasta `marker.js set-effort max` (vale para
  toda la ejecución; `--clear` lo borra). Un paso en nivel `max` (Fable) corre en potente hasta `marker.js set-models
  <trabajo>=max` o `--deep-review-fable`. Los dos se avisan una vez por ejecución.
- **El techo de esfuerzo**: `models.effort_ceiling` (`low`, `medium` o `high`), sólo con `mandatory_ceiling: true`. Baja
  el esfuerzo y avisa, como el techo de nivel.
- **Por herramienta**: en Claude Code van `model` y `effort` en cada `Agent` y en cada `agent()` de la revisión a fondo. En Codex,
  sólo los revisores (los lanza `reviewers-run`): `-m <equivalencia>` y `-c model_reasoning_effort=<x>`, con `max` como
  `xhigh`; el validador, el revisor de la historia y la revisión a fondo quedan «no disponible en Codex». En Cursor, ninguno.
- **Lo que queda escrito**: cada lanzamiento con modo deja un renglón en `models-launched.jsonl` de la carpeta de la
  ejecución, y el gancho de los `Agent` anota el `effort` que se lanzó de verdad. El renglón del pedido
  (`work-mode-choice.js pr-line`) dice «Modelo y esfuerzo:» por paso, con lo lanzado; nunca «corrió con» en un paso que
  no lanzó el arnés.

**Lo que no protege:**
- `marker.js set-effort max` lo escribe la sesión cuando el dev lo pide, con la misma confianza que `set-models`: el
  arnés no comprueba que el pedido fue del dev.
- En Codex, lo que lanza el modelo (validador, revisor de la historia, revisión a fondo) corre con el modelo del despliegue.
- Cursor se reconoce sólo si la máquina lo declara como proveedor de modelos (`models.provider: cursor` en su
  configuración); sin eso, la ejecución se trata como de Claude Code.
- La revisión del plan que se lanza con `workflow-lite.js` (sin la herramienta Workflow) no pasa el esfuerzo a su corredor.

---

## El tamaño de la corrida: liviana o completa

`pipeline.js start` clasifica cada story antes de lanzar nada (`lib/run-size.js`) y lo dice en una línea: tamaño,
motivo y tiempo estimado.

- **Liviana**: todos los archivos que la story declara (`files_to_create`, `files_to_modify`) son documentación o
  texto (`.md`, `.txt`, imágenes y capturas) o lo acompañan: las pruebas (`*.test.*`, fixtures), la lista de
  suites, `tasks/` y NOTICE/LICENSE. Una carpeta cuenta por sus archivos. Ninguno vive en una ruta de seguridad,
  de producción, del instalador o de la CI.
- Todo otro JSON es código; el que es un **control** (denegación, excepciones, renombres, lo que decide qué se
  publica) lo dice en el motivo. Un `.md` que el agente ejecuta (SKILL.md, CLAUDE.md, los pasos, los revisores) y
  un helper bajo `tests/` también son código.
- Cuenta lo declarado y lo que el cambio toca de verdad: una story que declara un `.md` y toca código es completa.
- **Completa**: todo lo demás. También una story sin archivos declarados, y una que toca la superficie compartida del
  repo (`deep_review_always_paths`) o un repo con `deep_review: always`.

Cuántos archivos o cuántos ACs ya no cambian el tamaño. En una completa siguen eligiendo el modelo, como antes.

Qué cambia en una liviana:

| Paso | Liviana |
|---|---|
| Implementar | las tandas de la story van juntas, en una sola corrida |
| Pruebas | `test-gate.sh` corre sólo las suites que leen algún archivo tocado; las demás quedan «diferidas por corrida liviana», con la lista |
| Revisores | todos en el modelo barato; los de completitud corren igual |
| Revisión a fondo | no corre (el portón dice «corrida liviana») |
| Cierre | no se pide la validación pesada del repo, salvo que el dev la nombre (`marker.js set-flag heavyValidationRequested true`) |

Siguen igual: validar la story, aprobar el plan, los revisores de completitud y la prueba de la guía.

**El tiempo estimado** es la mediana de las corridas del mismo tamaño archivadas en esta máquina
(`~/.claude/.tycon-pipeline/timing-history/`). Las corridas anteriores a esta regla se clasifican por lo que
tocaron. Sin ninguna, un número fijo (45 min la liviana, 180 la completa), dicho como «estimado sin historia».

**Forzar a mano**: `marker.js set-size liviana|completa --reason "<por qué>"`. Sin motivo no se escribe. Forzar a
liviana una story que declara código apaga la revisión a fondo a sabiendas: queda en `bypass.log`
(`SIZE_FORCED_LIGHT_WITH_CODE`).

## Cortar la sesión en los puntos de control (`pipeline.cut_session`)

La mayor parte del costo de una ejecución larga es releer la conversación en cada turno. En «Aprobar el plan» y en
«Hallazgos» la ejecución espera a una persona, y esa espera puede durar horas. Con `pipeline.cut_session` en `on`,
`next` ofrece cortar ahí (`marker.js cut`): la persona escribe `/clear` y la sesión nueva arranca con un aviso que dice
qué ejecución adoptar y qué releer, con las condiciones del pedido y las órdenes del dueño. El corte nunca se ofrece
con algo en vuelo (un revisor sin informe, la revisión a fondo sin resultado, la revisión del plan pedida o en curso, un
turno de tarea pesada de la sesión).

Sin valor vale `off`: la ejecución sigue en la misma sesión, como siempre. Se prende en el perfil del equipo (pestaña
Configuración del sitio, sección «El pipeline») o en una máquina con `TYCON_PIPELINE_CUT=on`. El consumo de una
ejecución cortada suma las conversaciones de todas sus sesiones; si falta alguna, la medición sale `parcial`.

---

## Roadmap de adopción (sin compromiso de fechas)

| Fase | Qué se hace | Cuándo |
|---|---|---|
| 1 (ya hecho) | Movement 1 + 2 + 3 desplegados — default conservador en equilibrado, económico como opt-in | 2026-05-27 |
| 1b (ya hecho) | Movimiento 4 desplegado — effort hint por complejidad (docs-only, extensión PIPE-C8) | 2026-07-11 |
| 2 | Monitoreo informal de los 3 advisors en equilibrado por 1-2 sprints (verificar que el cambio de `ac-coverage` de potente a equilibrado no degrada la calidad) | semanas siguientes |
| 3 | Si Fase 2 OK + dev quiere experimentar con el económico: setear `TYCON_PIPELINE_COST_TIER=lean` en su `~/.zshrc` y cablear el orchestrator para que lea `model_hints` (cambio mecánico chico, pero requiere validación cuidadosa del orchestrator) | post-validación |
| 4 | Si Movement 3 demuestra ahorro: wrappear como MCP `tycon-advisor` | futuro |
| 5 (rollback) | Si aparecen regresiones: revertir frontmatter del advisor afectado al potente (en el caso de `ac-coverage`) | reactivo |

---

## Rollback rápido por movimiento

| Movement | Cómo revertir |
|---|---|
| 1 | Cambiar el nivel en el frontmatter del advisor afectado (en el apodo de Claude Code: `model: haiku` → `model: sonnet` o `model: opus`). Commit + push. Propaga al equipo. |
| 2 | Default ya es sin cambios. Solo afecta callers que pasan `--cost-tier lean` explícito. Para limpiar: borrar `ADVISOR_COST_TIER` + `modelHintsForSet` + branch del handler `advisors`. |
| 3 | Ya retirado (ver Movimiento 3). |
| 4 | Borrar la sub-sección "Effort hint" de `step-01-start.md` §PIPE-C8 + la extensión en SKILL.md H.iii. Docs-only, sin código. |

---

## Anti-patterns / lo que NO se hizo

- **NO** se modificó el orchestrator del pipeline (skill `tycon-pipeline`) **en los Movimientos 1–3**. Movement 2 es metadata aditiva; la decisión de honrar el hint queda en mano del orchestrator cuando se decida hacerlo. (El Movimiento 4 SÍ extiende los docs del skill — SKILL.md H.iii + step-00 §PIPE-C8 — pero es advisory puro, sin código.)
- **NO** se bajaron al nivel económico advisors con judgment sintético. Falsos negativos en security/spec-first/realness son caros — no vale el ahorro.
- **NO** se agregó un MCP server. Movement 3 es un script standalone para validar el patrón antes de pagar el costo de un MCP nuevo.
- **NO** se compartió tracking de costos hacia un dashboard.

---

## Referencias

- Slide disparadora: Anthropic *Advisor Strategy — Give agents a cost-effective intelligence boost* (2026-05-27).
- Pattern related: [instinct-mining.md](integrations/instinct-mining.md) — mismo patrón "nivel económico silencioso, potente al pedir aprobación" para learnings del harness.
- Pipeline orchestrator: `~/.claude/agent-skills/skills/tycon-pipeline/SKILL.md`.
- Catálogo de advisors: `~/.claude/agent-skills/agents/tycon-*.md`.
- Script Movement 2: `~/.claude/agent-skills/skills/tycon-pipeline/scripts/pipeline.js` (función `modelHintsForSet`, tabla `ADVISOR_COST_TIER`).
- Movement 4 (fuente canónica de la mecánica del anuncio): `~/.claude/agent-skills/skills/tycon-pipeline/steps/step-01-start.md` §PIPE-C8 + SKILL.md H.iii (`computeModelHint` en `pipeline.js` es la señal mecánica).
