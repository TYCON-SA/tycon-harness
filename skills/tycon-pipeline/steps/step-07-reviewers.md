# Revisores

**Objetivo**: correr los advisors post-implementación sobre el diff resultante de «Implementar». A.i: siempre se corren los aplicables al tipo de proyecto, sin flags para saltear.

## Inputs

- `modified_files`: lista de archivos modificados (del paso Implementar)
- `repo_path`: path del repo

## Forma canónica (H17 §4) — `pipeline.js`, NO inferir a mano

`pipeline.js advisors` y `smart-reloop` corren primero, en seco, los controles del commit sobre el cambio entero
(`lib/commit-checks-first.js`). Si frenan, la vuelta no se lanza: se arregla antes de revisar, porque arreglarlo después
cambia la huella y vence lo revisado. En el repo del arnés corre además la prueba de la CI que frena nombres de
plataforma nuevos en el núcleo: el gancho del commit no la corre, y sin esto el nombre salía recién en el pedido. La
vuelta se cuenta como servida recién cuando los revisores se lanzan: un pedido frenado o rechazado (los controles del
commit, la lista de archivos vacía) o el chequeo previo de la ventana de permiso no gastan una vuelta.

**🔴 La AUTORIDAD del set de advisors es el script, no este markdown.** Antes de invocar,
corré:

```bash
node ~/.claude/agent-skills/skills/tycon-pipeline/scripts/pipeline.js advisors \
  --repo <repo_path> --story <story_path> --files <modified_files...>
```

Devuelve JSON con `{ base, completitud, conditional, all, required_count, context_file, batch_rule, packs, story_path_para }`. **Invocá
EXACTAMENTE los advisors de `all`** — no los elijas, no infieras, no cherry-pickees.
El script además:

- **`packs`**: los paquetes de revisores cargados para este repo, con sus revisores.
  Los revisores de un producto o de un cliente (convenciones de plugins Bizuit; plugins hermanos;
  el adaptador de un cliente) no viven en el código del pipeline: viven en `packs/<nombre>/pack.json` de agent-skills
  (o `TYCON_PACKS_DIR`) y entran a `base`/`conditional` según su manifiesto. **El anuncio previo
  los muestra siempre** — y `packs: []` se dice explícito («sin paquetes instalados: corre sólo el
  núcleo»): que el equipo corra sin su paquete se ve en la primera corrida, no al mes. Si el comando
  sale con exit 2 nombrando un archivo, un revisor y un motivo, un paquete está roto o falta: se
  frena y se arregla; no se «sigue sin él».
- **Triggers de contenido sobre líneas AGREGADAS del diff** (`git diff -U0`), no sobre el
  archivo entero — el set típico baja de 10-13 a 6-8 advisors sin perder cobertura real.
- **`context_file`**: digest de story + file list + diff con hunks, generado en
  `advisor-context/<sid>-iter<N>.md` de la carpeta del estado (`~/.tycon/state`; sin mudar, `~/.claude/.tycon-pipeline`). Es el **INPUT PRIMARIO**
  de cada advisor — pasalo en el prompt en vez de hacer que cada subagente re-lea todo.
- **`frozen`**: lo que se revisa, congelado (historia 8.161). Al lanzar la vuelta, `advisors` y `smart-reloop` sellan el
  repo de la historia, el del código y cada repo hermano declarado en el que la historia declara archivos (uno declarado
  y sin tocar no se sella ni se copia; si la historia no declara ningún archivo, todos), y arman una copia de sólo
  lectura de cada uno en la carpeta de estado del
  pipeline: `[{ repo, tree, copy }]`. El `context_file` nombra cada copia y su sello: **los revisores leen la copia, no
  la carpeta viva**. Si no se puede sellar o copiar, la vuelta no se lanza (sale 2 con el motivo). La foto de la vuelta
  (`snapshot-iter`) guarda ese sello, y «Preparar el pull request» compara lo que se guarda contra él.
  Los que necesitan la story completa (`story_path_para` de la salida: el spec-first del núcleo
  y los revisores de paquetes con `needsStory`) reciben **además** `story_path`.
- **`context_file_overrides`** (2026-07-28): mapa `{advisor: path}`. **Si un advisor figura
  acá, pasale ESE archivo en vez del `context_file` compartido.** Hoy sólo lo usa
  `tycon-story-validator`: su superficie real es la story, no el diff, así que recibe el
  digest + la lista completa de archivos + **sólo los hunks con marcas de deuda diferida**
  (lo que VAL-C5 necesita). Medido: **-44% de tokens**, y en el A/B encontró un hallazgo MÁS
  que con el contexto completo. Es el ÚNICO recorte por advisor cableado — el recorte general
  se midió y **no paga en .NET** (0% de ahorro: todo el diff es código y le corresponde a
  todos). Evidencia y baseline: `baseline/` de la carpeta del estado (`~/.tycon/state`; sin mudar, `~/.claude/.tycon-pipeline`).
- **Notas de los paquetes**: si un paquete activo en el repo trae `reviewer-notes/<revisor>.md`, el `context_file` y
  cada override ya la traen, después de las reglas del repo, con el título «Para `<revisor>` — paquete `<paquete>`».
  Cada revisor del núcleo aplica la suya; no hay que hacer nada más (lib/reviewer-notes.js).
- **`reglas_revisores`** — **§Reglas del repo**: el estado de la sección
  `## Reglas para revisores` del `CLAUDE.md` del repo. Con `estado: 'presente'`, el `context_file`
  y cada override **ya empiezan** con esas reglas marcadas como «reglas a verificar» — no hay que
  hacer nada más: los revisores ya no cargan el `CLAUDE.md` (`omitClaudeMd: true`), y
  esas reglas les llegan sólo por acá. **Si el estado NO es `presente`, decíselo al dev en UNA
  línea, una vez por corrida, y seguí**: *«este repo no tiene «Reglas para revisores»: los
  revisores no ven sus reglas propias»* (con `no_medido`, agregá el `motivo`). Nunca frena. Por
  qué pegadas y no leídas del `CLAUDE.md`: con el archivo entero cargado el revisor detectó 10 de
  20 violaciones plantadas; con la sección pegada, 17 de 20 y la mitad de tokens. Cómo se
  escribe la sección: `~/.claude/tycon-harness/guides/reviewer-rules.md`.
- **`batch_rule`** (ventana deslizante, 2026-07-30): **MÁXIMO 4 subagentes VIVOS a la
  vez** (máquina dev 8c/16GB — regla explícita acá, no solo en CLAUDE.md global). El cap
  es de CONCURRENCIA, no de orden: al llegar la notificación de que un advisor terminó,
  lanzar el siguiente del set **en ese mismo turno** — no esperar a que termine el grupo
  entero (antes: "tandas" discretas; con 3 advisors de 3 min y uno de 7, la espera por
  tanda dejaba 3 slots ociosos 4 minutos). **NUNCA** el set completo en un solo mensaje
  paralelo si supera 4. `check-count` no depende del orden (valida membership por nombre
  contra `expected[]`), así que la reposición por slot no toca el accounting.

  🔴 **Cap reducido con el pase adversarial en vuelo (Fase B, 2026-07-30)**: si `marker.adversarial`
  existe (visible en el output de `pipeline.js next`, o con `marker.js get`) y **todavía
  no llegó la notificación de término del workflow en esta sesión**, el pase adversarial
  lanzado al cerrar «Implementar» sigue corriendo — y ese workflow NO es 1 proceso: son 6 hunters
  en ventana de 4 (`TYCON_HUNTERS_WINDOW`) + verificadores en ventana de 3. Mientras esté vivo, la ventana baja a **MÁXIMO
  2 vivos** (valor conservador A MEDIR — la primera corrida real cuenta procesos pesados
  simultáneos, no solo cronometra, y con esa medición se fija el cap definitivo).

  **La señal de término es la NOTIFICACIÓN del workflow, NO `deepReviewDone`** — ese flag
  lo marca recién el pase adversarial al procesar el output (después de este step): usarlo como
  condición dejaría el cap en 2 hasta el final aunque el workflow haya terminado hace 20
  minutos. `deepReviewDone` solo sirve como señal en un retome en frío (sesión nueva,
  donde la notificación ya no se puede observar); ahí, si `adversarial_is_ours: false`
  en `pipeline.js next`, el workflow está muerto → cap 4 (y el pase adversarial va a relanzarlo).

  🔴 **Al llegar la notificación del workflow durante este step**: la ventana vuelve a 4,
  y **en ese mismo turno se escribe el output crudo a `<RUN_DIR>/step-05b-adversarial.md`**
  (`confirmed[]` + `all_lenses[]` + runId). Es el ÚNICO momento en que ese contenido
  existe — una compactación de contexto en unos revisores largos lo borra del transcript y
  «Hallazgos» consolidaría sin los findings adversariales sin que nadie se entere. El pase adversarial
  lo lee de ese archivo, no del transcript. NO procesar los findings acá (eso es del
  pase adversarial) ni marcar `deepReviewDone`.
- **Persiste `expected[]`** en la línea `step5-start` del log — es contra eso que
  `check-count` valida después.

## Corrida liviana — todos los revisores en el modelo barato

Con la story liviana, `advisors` devuelve `run_size: liviana`, `cost_tier: liviana` y el modelo barato para TODOS
los revisores del set (`model_hints`, o `reviewer_models` con la configuración de la organización). Pasarlo como
`model:` a cada `Agent()`. El set no se achica: los revisores de completitud corren igual (un texto puede contradecir
el código). Anunciarlo en la línea de la regla B: «corrida liviana: N revisores en <modelo>».

## Paso PREVIO al fan-out — `mech-check` (determinista, ~ms, 0 tokens)

**ANTES de invocar cualquier subagente**, corré:

```bash
node ~/.claude/agent-skills/skills/tycon-pipeline/scripts/pipeline.js mech-check \
  --repo <repo_path> --story <story_path> [--files <modified_files...>]
```

Checks deterministas: ACCOV-C1 (cada test de la tabla `### Tests` existe — por
Trait/tag/T-ID/nombre), ACCOV-C5 (AC sin test), DEFTR-C1/C2 (deferrals), WIRING-C1
(componente exportado sin uso). Output:

- `findings` **confirmados** → van DIRECTO al reporte consolidado de «Hallazgos», sin advisor.
- `ambiguous` + `llm_escalation` → lista de advisors a invocar SOLO si hay ambiguos.

**Consecuencia (MECH-2, cableado 2026-06-11; recalibrado el mismo día por la
verificación adversarial — antes esto era doc sin wiring y el expected[] igual
exigía los 3 lean)**: `pipeline.js advisors`/`smart-reloop` corren mech-check
inline y DESCUENTAN del set/expected automáticamente:
- `tycon-deferral-tracker`: **iter 1 SIEMPRE corre** (per-item + engram +
  DEFTR-W1..W3 son juicio LLM — el `includes()` global del mech NO los cubre;
  la versión inicial que lo descontaba desde iter 1 lo mataba PERMANENTE,
  regresión CRITICAL atrapada por los verificadores); descontado en iter≥2 si
  DEFTR-* salió sin ambiguos (el delta lo cubre DEFTR-C2 mecánico).
- `tycon-ac-coverage-checker`: ídem — descontado SOLO en iter≥2 (sus checks de
  juicio C2/C3/C6 corren en iter 1; en re-loops el delta lo cubren C1/C5 mecánicos).
- el revisor de cableado (prefijo WIRING, de su paquete): **NUNCA descontado** — mech solo cubre WIRING-C1;
  los callsites/testids/endpoints sin caller (C2..C5) son del advisor (una acción
  del store sin UI que la llame vive exactamente ahí).
- Si mech-check NO pudo correr (story ilegible → ambiguo familia MECH) → CERO
  descuentos (fail-closed).
El output trae `mech_discounted` + `mech_findings`; los findings confirmados van
DIRECTO al informe de «Hallazgos». Anunciar el resultado junto al anuncio de la regla B.

Después de que todos devuelvan, en vez del count-check manual (Regla C), corré:

```bash
node ~/.claude/agent-skills/skills/tycon-pipeline/scripts/pipeline.js check-count \
  --repo <repo_path> --story <story_path> --files <modified_files...>
```

`check-count` lee las invocaciones **REALES** de subagents (el hook `on-advisor-run.js` PreToolUse
Task loguea cada uno desde el `step5-start` que marca `advisors`), NO un `--ran` self-reportado —
así el LLM **no puede falsear el conteo** (CF-2 2026-05-21). Valida contra el **`expected[]`
persistido del último `step5-start`** — NO contra "el set completo": un subset legítimo tras
`smart-reloop` pasa, porque el expected de esa iteración ya es el reducido. **FALLA CERRADO
(exit 2) si hay `step5-start` con 0 spawns registrados** — sin log no hay verde. Confiar en la
lista del agente lo decide la persona («autorizo trust-ran»). Exit 2 + lista de faltantes → NO avanzar
a «Hallazgos» hasta exit 0. **Verifica la completitud del set de forma mecánica, no por disciplina**.
Residual: nada *fuerza* a invocar `pipeline.js`/correr los advisors — eso lo
cierra la máquina de estados del pipeline.

> ### 🔴 El silencio del registro NO significa "no corrieron" (2026-08-25)
>
> Hay **dos** registros de corridas de advisors y contestan cosas distintas:
>
> | Registro | Quién lo escribe | Qué prueba |
> |---|---|---|
> | `gates.log` (`check=advisors`) | el comando `run-check` — **si alguien lo tipea** | que el gate se corrió |
> | `advisor-runs/<sesión>.jsonl` | el hook, en **cada spawn real** | que los advisors se abrieron de verdad |
>
> El primero es **voluntario**: saltearse el marcador no deja rastro de haberse salteado. Caso
> medido: la corrida del 15-ago dejó **0 entradas** con un reporte consolidado de 6 hallazgos
> reales — o sea, los advisors **sí** corrieron. Por eso **una entrada faltante nunca se reporta
> como incumplimiento sin mirar el registro automático primero**:
>
> ```bash
> node ~/.claude/agent-skills/skills/tycon-pipeline/scripts/pipeline.js advisor-runs --story <id>
> ```
>
> Ese comando lee las dos capas del registro automático: el detalle por spawn (7 días) y el
> **resumen durable** que la poda deja antes de borrar (repos, stories y conteo por advisor, para
> siempre). Desde el 2026-08-25 cada línea lleva `repo` y `story`; lo anterior a esa fecha no los
> tiene y el comando lo dice. **Escribe, nunca bloquea** — medir primero, bloquear después, si
> alguna vez.

> En re-loop (regla D.i): re-corré `pipeline.js advisors` sobre el diff actualizado — el set
> es el mismo (mismo diff → mismo set), así que NO hay excusa para cherry-pick **manual**.
>
> **SPEED-1 (2026-05-27; data-path reparado 2026-06-11) — alternativa determinística**: si querés
> ahorrar advisors cuya surface no fue tocada por los fixes, usá
> `pipeline.js smart-reloop --iter N`. El delta se computa desde **`fileEvents` con
> timestamp** (escritos por `on-edit.js` — fix 2026-06-11: antes el data-path estaba roto
> y degradaba a names-only) con **fallback por mtime de filesystem** para markers sin
> fileEvents, así que cubre también **RE-EDICIONES de archivos ya tocados**. Los `--files`
> se VALIDAN (paths fantasma por shell-quoting → abort exit 2, no fail-open).
> Devuelve `{rerun, skipped}` con razón mecánica por advisor — NO es cherry-pick
> por inferencia LLM, es decisión del script con tabla `ADVISOR_AUDITED_SURFACE` declarada
> en pipeline.js. TODA invocación con `--iter N>1` (smart-reloop, force-full, o `advisors`
> fallback) emite **`reloop_model_hints`**: advisors tier deep (nivel potente) → **pasar
> el equilibrado (`model: sonnet`) al Agent() es MANDATORY** — única excepción: el delta toca specs
> (anunciarlo). Persiste `expected=rerun` en el log (coherente con `check-count`).
> **Con `reviewer_models` en la salida** (la organización declaró `team-repos.json → models`, o el dev
> pidió un modelo para la corrida con `marker.js set-models`) ése es el ÚNICO campo de modelos de revisores: pasar
> `model: reviewer_models[<revisor>].model` a CADA `Agent()`, en la primera vuelta y en las siguientes (no salen
> `model_hints` ni `reloop_model_hints`). En las vueltas siguientes cada entrada trae `first_round` (el modelo de la
> primera vuelta, ya recortado al techo): la excepción «el delta toca specs» usa `first_round`, nunca el frontmatter.
> `models_warnings` (algo se bajó al techo de la organización, un pedido que no aplica) se anuncia en 1 línea;
> `codex_note` aclara que en Codex los revisores usan el modelo con que se desplegaron.
> **Con modo de trabajo**, cada entrada de `reviewer_models` trae además `effort`: pasar
> `effort: reviewer_models[<revisor>].effort` a CADA `Agent()` junto con su `model`. Un `disponible` en la salida
> («no disponible en Cursor») dice que la herramienta no deja fijarlos: los revisores se lanzan como siempre. En Codex,
> el lanzador de los revisores ya pasa el modelo y el esfuerzo a cada proceso.
> Requiere la FOTO de la iteración N-1: el sello que tomó el lanzamiento de esa vuelta (`smart-reloop`, o `advisors`
> en la primera), que el arnés copia solo (aviso `📸`) — no hay que llamarla. Lo editado después de lanzar la vuelta
> no lo vio nadie: entra en ESTE delta. Si el JSON trae `suspect_late_snapshot: true`
> (y su aviso por stderr), esa foto se fechó después del último revisor y tapó código: el delta ya
> se recalculó cortando por el último lanzamiento, así que ESTA vuelta lo incluye.
> Anunciá los `skipped` con razón (regla B verbosity) antes de invocar el set reducido.
> Si sospechás regresión silenciosa → `--force-full-reloop` devuelve set completo.
> Ver SKILL.md §D.i.1 detalle.

## Matriz de triggers — vive en pipeline.js, NO acá

La matriz completa (set base por framework + condicionales por trigger de contenido) vive en
`computeAdvisorSet()` / `computeConditional()` de `pipeline.js` — **única fuente editable**
(anti-CF-1; hay guard test `scripts/tests/test-pipeline-coverage.js` que detecta drift).
Referencia humana de la tabla anterior: este archivo en git history.

## Regla anti-olvido (hard requirement — B+C combinados)

### B — Pre-flight anuncio obligatorio

**Antes** de invocar los advisors, el orquestador DEBE anunciar explícitamente qué advisors va a correr y cuáles se saltean con razón. El anuncio DEBE listar los **3 sets**: base, completitud, condicionales. Sin el anuncio explícito de los 3 sets → bug.

```
Revisores:
  mech-check: X findings confirmados (→ directo a «Hallazgos» sin advisor);
              escala (llm_escalation): tycon-deferral-tracker [o "ninguno"].
  Paquetes: bizuit (3 revisores) · clients (2) [o "packs: [] — SIN paquetes instalados, corre sólo el núcleo";
            si `packs_declarados` no es null: "restringido por el repo a: <lista>" — un [] ahí es «restringido a ninguno», no «ninguno instalado»].
  Base (según stack, hasta 4): los de convenciones del paquete bizuit que aplican (×1-2 en monorepo),
            tycon-plugin-tests-coverage, tycon-plugin-security-basics.
            (tycon-story-validator post-impl pertenece a COMPLETITUD — el JSON del script manda.)
  Completitud: tycon-spec-first-checker [APLICA — Mary+GOLD];
               feature-wiring cuando el diff trae una pantalla (.tsx/.jsx, salvo app Next)
               o un endpoint .cs (mech no cubre C2..C5; no depende de detectar React);
               ac-coverage y deferral-tracker [iter 1 sí (si aplican);
               iter≥2 solo si mech-check los escaló] — citar mech_discounted.
  Condicionales: + <revisor de un paquete> (su condición: matchea **/Hubs/*.cs)
                 + <otro revisor de un paquete> (su condición: database/*.sql)
                 [O "ninguno aplica para este diff" si no hay triggers].
  Skipped: <revisor de paquete> (su condición no se cumplió: no hay .cs) — solo si aplica.
  Total: N advisors a invocar en ventana deslizante de <cap> vivos (<4 | 2 — el pase adversarial está en vuelo>).
```

Si la detección resulta ambigua (ej: monorepo con `.cs` y `.tsx` pero ningún file cambiado en uno de los lados), **preguntar al usuario** qué advisors correr antes de seguir.

### C — Post-flight count check

Después de recibir reportes de todos los advisors invocados, **antes de avanzar a «Hallazgos»**, el orquestador DEBE chequear:

```
Revisores, verificación:
  Set base esperado: 4. Ejecutados: <count_base>.
  Set completitud esperado: spec-first + feature-wiring (pantalla o endpoint en el diff); ac-coverage y
  deferral-tracker según iter (1 sí si aplican / ≥2 solo escalados) — el expected[]
  persistido YA viene descontado (mech_discounted), validar contra ese.
  Condicionales esperados según triggers: <list>. Ejecutados: <list>.
  Total esperado: <N> (= expected[] persistido en step5-start). Total ejecutado: <M>.
  Diff: <none / faltan: X, Y, Z>.
```

El "esperado" NO se infiere: es el `expected[]` que `pipeline.js advisors` persistió en la
línea `step5-start` del log — lo mismo que `check-count` valida mecánicamente (un subset
legítimo tras `smart-reloop` es válido porque el expected de esa iteración ya es el reducido).

Si `M < N` (faltan advisors) → **STOP y NO avanzar a «Hallazgos»**. Reportar al user qué advisor falta + razón (olvido / técnico). Después invocar el/los faltantes en mensaje paralelo separado, esperar reportes, recontar. Solo avanzar a «Hallazgos» cuando `M == N`.

**Anti-patrones**:

- Invocar advisors "a ojo" sin leer esta tabla saltea alguno (por ejemplo `react-conventions`). Lo cierra la regla B (anuncio explícito).
- Correr sólo el set base y saltear en silencio los de completitud (`tycon-story-validator post-impl`, `tycon-spec-first-checker`, `tycon-deferral-tracker` y, con su paquete activo, el revisor de cableado). Lo cierran la regla C (count check post-flight) y la sección hard-listed al top de SKILL.md, para no depender de que el agente lea este paso completo.

Dejar estos pasos implícitos es causa de bugs silenciosos (bypass de reglas de convenciones + completitud). NO se pueden inferir desde "el set base suficiente" o "esto parece simple". Las 3 reglas A+B+C son no-negociables.

**Anuncio de condicionales**: si un trigger condicional se cumple, agregar al anuncio una línea extra. Ejemplo:

```
Detección: .cs modificados, sin frontend en el diff → set base: <convenciones .NET del paquete> + tests-coverage + security-basics.
Detección extra: diff incluye `Hubs/NoticesHub.cs` (su paquete pide **/Hubs/*.cs) → + <revisor de hubs del paquete>.
Detección extra: `Workers/OrderSyncWorker.cs` declara `IHttpClientFactory` → + <revisor de clientes HTTP del paquete>.
Set final paralelo: los tres de base + los dos del paquete (con su nombre, tal como los devuelve `pipeline.js advisors`).
```

Ejemplo de un stack Next.js + Postgres (los revisores del stack vienen de su paquete; el de costo de LLM es del núcleo):

```
Detección: package.json tiene "next" + .ts(x) modificados → set base: <convenciones Next.js del paquete> + tests-coverage + security-basics.
Detección extra: diff toca `src/db/schema.ts` y `drizzle/0008_xxx.sql` → + <revisor de migraciones del paquete>.
Detección extra: diff toca `src/app/api/auth/[...nextauth]/route.ts` → + <revisor de sesiones del paquete>.
Detección extra: diff toca `src/lib/llm/rerank.ts` (importa @anthropic-ai/sdk) → + llm-cost-reviewer.
Set final paralelo: el set de base + cada revisor de paquete que entró (con su paquete) + llm-cost-reviewer.
```

## Acción — invocación paralela

**Importante — ANTES del primer `Agent(...)`, resolver el CAP de esta corrida**: mirar
`adversarial` en el output de `pipeline.js next` (o `marker.js get`) → si `marker.adversarial`
existe y el workflow sigue en vuelo (ver §Cap reducido arriba), el cap es **2**; si no, **4**.
🔴 **El cap resuelto acá GANA sobre el número del `batch_rule` del script** — el script no conoce
el estado del pase adversarial. Los advisors se invocan con tool calls `Agent(...)` en background (COMM.iii)
bajo **ventana deslizante de `<cap>` vivos**: los primeros `<cap>` salen en un solo mensaje
paralelo; al llegar cada notificación de término se lanza el siguiente del set en ese turno,
manteniendo ≤`<cap>` vivos hasta agotar el set. A cada uno se le pasa el `context_file` como
input primario.

**Avisos al dev bajo ventana deslizante**: con reposición continua no hay "tanda" discreta —
el corte del aviso agrupado es por HITO, no por conteo: UN aviso cuando el set va por la
mitad y UNO al completarse (2 por iteración, fijos). Nunca un mensaje por advisor.

**Opt-in `bmad-code-review` (2026-07-30)**: si el dev pidió code-review para esta story, sus
3 reviewers entran al MISMO pool de slots (≤4 vivos) como si fueran advisors del set — el
permiso de correrlo en paralelo con los advisors TYCON está en `bmad-contract.md`, en su sección.

El set lo devuelve el script. Los cuatro de abajo son el **set de completitud** que arma
`pipeline.js advisors`, y no entran los cuatro siempre: `tycon-story-validator` y
`tycon-spec-first-checker` van siempre que haya story; `tycon-ac-coverage-checker`, sólo si la
story tiene `## Acceptance Criteria` o `### Tests`; `tycon-deferral-tracker`, sólo con bloque
`pipelines:` o skips agregados. Están acá para que sepas qué esperar en `all`, no para que los
agregues a mano. Si alguno NO aparece en `all`, el script lo descontó (condición no cumplida, o
MECH-2 en iter≥2): **no lo invoques igual**.

- `tycon-story-validator` en `phase: post-implementation` para chequear Gate 1 del DoD (VAL-C5 — deferrals abiertos en código + VAL-C6 — pipeline blocked sin `blocked_by` + VAL-W15 — la story no dice lo que se implementó). En los re-loops, el script lo saca del set después de dos veredictos limpios seguidos (ver §«Story-validator post-implementation»).
- `tycon-deferral-tracker` (CRITICAL inmediato) — **iter 1: SIEMPRE que aplique** (per-item + engram + DEFTR-W1..W3 son juicio LLM no mecanizable); **iter≥2: solo si `mech-check` lo escaló** (el descuento del expected lo aplica `pipeline.js` — MECH-2). Las condiciones de aplicación las evalúa el script.
- `tycon-ac-coverage-checker` (CRITICAL inmediato — Gate 1.5) — **iter 1: SIEMPRE que aplique** (ACCOV-C2/C3/C6 son juicio LLM); **iter≥2: solo si `mech-check` lo escaló** (descuento MECH-2 automático en el expected). Por qué: sin él, una story se marca `done` con ACs/Tests sin implementación que sólo detecta una revisión manual.
- `tycon-spec-first-checker` (CRITICAL inmediato — re-check post-implementation) sobre cada story Mary+GOLD. Cierra el loop **código → spec** detectando scope creep no documentado. Ejemplos de lo que atrapa: wiring implementado antes del spec, un error mapping sin AC, un filtro por tenant sin AC, un response shape decidido durante la implementación. El advisor también corre pre-coding en «Implementar» — este re-check captura drift residual de coding phases sin pre-flight (spikes, runtime fixes).

### Bajo Codex — los revisores los lanza el pipeline

Con Codex **no** se le pide al modelo que lance agentes: un modelo que no usa esa herramienta no lanzaba ninguno y el
conteo quedaba vacío. Después de `pipeline.js advisors` (o `smart-reloop`), el paso corre:

```bash
node ~/.claude/agent-skills/skills/tycon-pipeline/scripts/pipeline.js reviewers-run --repo <repo> --story <story>
```

Lanza cada revisor del set de la vuelta como un proceso `codex exec -p <revisor>` aparte (entrada cerrada), con la misma
ventana (4 vivos; 2 con el pase adversarial en vuelo), el `context_file` de la vuelta y el modelo de la sesión de Codex
si `start` la recibió con `--codex-session` (si no, el del perfil). Anuncia el set y el modelo de cada uno antes de
lanzar (regla B), deja cada reporte en `step-05-advisor-reports/<revisor>.md` y anota cada uno en el registro que lee
`check-count`: un revisor que salió distinto de 0, que pasó su tope (`TYCON_REVIEWER_TIMEOUT_MS`, 15 min) o que no dejó
reporte no cuenta. Si se corta, volver a correrlo corta lo que quedó vivo y saltea los ya hechos. Sin `codex` o sin el
perfil de un revisor sale 2 sin lanzar nada. Con Claude Code este comando no se usa: los revisores van con `Agent(...)`.
La salida de `advisors` y `smart-reloop` trae el comando armado en `launch`.

**Necesita red.** Los revisores son procesos de Codex que llaman al modelo, y heredan la caja de arena del comando que los
lanza. En la caja de arena sin red (la de `workspace-write` por defecto) no llegan ni a Ollama ni a la nube:
`reviewers-run` lo detecta, sale 2 sin lanzar y lo dice. Correr el comando fuera de la caja de arena, con la aprobación de
la persona: la red queda abierta sólo para ese comando. Bajo `codex exec` sin aprobaciones no hay a quién pedir; la salida
es `sandbox_workspace_write.network_access = true` en el perfil de la sesión, que le da red a todo comando del modelo:
eso lo decide la persona. Volver a correr `check-count` no cambia nada.

### 🔴 Formato de salida de CADA advisor — obligatorio en el prompt (COMM.iii, 2026-07-27)

El usuario VE el bloque que devuelve cada subagente. Sin esta instrucción, seis advisors devuelven seis
reportes de 30+ renglones con rule IDs y `archivo:línea`, uno detrás de otro: un muro. **Todo `Agent(...)`
de este step cierra con este párrafo**:

```
Formato de tu final report — el mensaje que devolvés:
arrancá con 1-3 bullets en castellano llano: qué encontraste y si bloquea. Sin rule IDs, sin
archivo:línea, sin nombres de regla en los bullets. Después, la acción, si la hay, en una línea. El
DETALLE (archivo:línea, tablas, repros) no va en el reporte ni a un archivo: si lo tenés, decí "tengo
el detalle, pedímelo". Tu reporte entero tiene que entrar en menos de 1000 caracteres de prosa; no
enumeres lo que revisaste y salió bien. El ÚLTIMO renglón es SIEMPRE el veredicto, solo, sin viñeta
ni negrita adelante, con la regla de cada hallazgo UNA VEZ POR HALLAZGO (dos del mismo tipo, dos veces):
Veredicto: limpio
Veredicto: hallazgos (SEC-C1, SEC-C1, SEC-W2) · bloquea: sí
Si el prompt trae lo que reportaste en la vuelta anterior, sumá al renglón los críticos de esa vuelta que confirmás
arreglados, una vez por hallazgo, aunque hoy reportes otro con el mismo código:
Veredicto: hallazgos (SEC-C1) · bloquea: sí · resueltos (SEC-C1, SEC-C3)
Veredicto: limpio · resueltos (SEC-C1)
Si un hallazgo ya estaba antes del cambio (el diff no lo introdujo), sumá al renglón su regla en
«preexistentes (…)», una vez por hallazgo; va a seguimiento y no abre otra vuelta. Ante la duda, no es
preexistente. En el detalle, marcalo «preexistente»:
Veredicto: hallazgos (SEC-C1, SEC-W2) · bloquea: no · preexistentes (SEC-C1, SEC-W2)
```

**Lo preexistente lo marca el revisor, no quien arregla.** El arnés lee la parte «preexistentes (…)» del renglón
(`lib/reported-criticals.js`) y `write-findings` acepta `"deuda": "preexistente"` (con `"disposition": "deferred"`)
sólo para los hallazgos de ese revisor, hasta cuantos marcó para esa regla, y sólo si el hallazgo cae fuera de lo que
cambió la historia contra la base de la corrida (`lib/preexisting-scope.js`); un archivo que vive en un repo hermano, contra
la rama principal de ese hermano tal como estaba al arrancar la corrida, y una ruta que está en los dos, en los dos. Lo
demás queda `open`, también cuando la base o el diff no se pueden leer, o cuando el hermano no tiene commits propios
sobre su rama principal. La base del hermano sale de las fechas de commit: lo commiteado en él antes de arrancar la
corrida cuenta como de antes, igual que en el repo de la historia. Un crítico preexistente sigue anotado como crítico, aunque el revisor lo nombre sólo
en «preexistentes (…)», y lo decide una persona al cerrar.

**En la vuelta 2 en adelante, el prompt de cada revisor que vuelve trae su veredicto de la vuelta anterior y el detalle
de esos críticos** (archivo y qué era), del archivo donde el orquestador dejó lo que devolvió. Sin eso no puede
confirmar nada. La parte «resueltos (…)» la lee el arnés como comprobación del arreglo, igual que una cuenta que baja:
sale del revisor, nunca del agente. Sin ella, un hallazgo nuevo con el mismo código deja el arreglo de la vuelta
anterior «sin comprobar», y eso cuesta otra vuelta o la exención del dueño. El arnés cuenta, por revisor, hasta lo que
ese mismo revisor reportó en su reporte anterior: no confirma lo que no reportó, ni más de lo que reportó.

**El renglón de veredicto lo lee el arnés** (`lib/reported-criticals.js`): al terminar cada revisor, el gancho del fin
del subagente (`on-advisor-done.js`) lee sus palabras de su propia transcripción y anota cada regla crítica con cuántas
veces la reportó. `write-findings` y el cierre de «Hallazgos» frenan si `findings.json` no las trae. Un revisor que no
cierra con ese renglón queda «no pude leer lo que reportó», y el cierre no pasa hasta que vuelva a correr o una persona
lo exima. Si el detalle hace falta, se le pide al revisor con un mensaje: su respuesta también se lee y se suma. El
mismo gancho deja lo que devolvió cada revisor (y el detalle, si se lo pidieron) en
`<RUN_DIR>/step-05-advisor-reports/<advisor>.md` y anota su huella; el orquestador **no** escribe ese archivo. Es la
constancia que mira el pre-commit: uno escrito o cambiado a mano no trae esa huella y no cuenta. El cruce no lo usa.
`<RUN_DIR>` es `.advisors/pipeline-runs/<clave>-<sello>/`, la ruta que imprime
`pipeline.js run-dir --story <s> --repo <r> --create` (con un número repetido en el repo la clave es
`<tema>__<número>`; armarla a mano parte la corrida en dos carpetas). La regla completa del formato y por qué se
endureció está en el bloque `TYCON_BLOCK:response-style` de `~/.claude/CLAUDE.md` §"Lo que devuelve un SUBAGENTE".

⚠️ **Es la 3ra vez que este problema se da por arreglado** (feedback del dev 2026-07-25, 2026-07-27 y
2026-07-27 otra vez). Las dos veces anteriores la regla vivía SOLO en el `CLAUDE.md` y dependía de que el
orquestador se acordara de copiarla a cada prompt. Por eso ahora vive acá, en el step que lanza el
fan-out: si se olvida, el reporte largo es responsabilidad de quien lo lanzó.

### Diversidad de modelo en la verificación (opt-in — sugerencia 2026-07-02)

**OPT-IN, default OFF.** `bmad-dev-story` cierra con un tip: *"run code-review using a **different**
LLM than the one that implemented"*. La correlación de errores entre implementador y revisor del
MISMO modelo es real: un blind spot del implementador tiende a ser blind spot del revisor si es el
mismo modelo. Los `reloop_model_hints` de TYCON hoy varían el modelo por **costo**, no por
diversidad.

Si el repo declara `advisor_model_diversity: true` en `.tycon/advisors.yaml` (o el user lo pide),
en **iter 1** correr AL MENOS un advisor CRITICAL de detección pura —`tycon-plugin-security-basics`
o `tycon-silent-failure-hunter`— con `model:` distinto al que implementó la story («Implementar»). El
mecanismo ya existe (`model:` en `Agent()`); esto es una regla de proceso, no código nuevo.
Anunciarlo en la regla B. **No es mandatory** — se mantiene opt-in a propósito para no inflar la
superficie del pipeline (reglas mandatorias + opt-in mal calibradas degradan).

```
# Arranque de la ventana (<cap> tool calls paralelas en un response — 2 si el pase adversarial está en vuelo;
# con cap 2, los dos primeros son los CRITICAL-inmediatos del set):
Agent(subagent_type: "tycon-plugin-{conventions}", prompt: "context_file: <path>. ...")
Agent(subagent_type: "tycon-plugin-tests-coverage", prompt: "context_file: <path>. ...")
Agent(subagent_type: "tycon-plugin-security-basics", prompt: "context_file: <path>. ...")
Agent(subagent_type: "tycon-story-validator", prompt: "context_file: <path>. post-implementation phase. Validar VAL-C5 (deferrals abiertos del propio story) y VAL-C6 (pipeline blocked sin blocked_by). modified_files: [...]")

# Siguientes (uno por cada notificación de término, manteniendo ≤4 vivos):
Agent(subagent_type: "tycon-spec-first-checker", prompt: "context_file: <path> + story_path, repo_path, modified_files, phase: post-implementation — cross-check diff vs spec. SPEC-C1 (endpoint REST nuevo sin AC), SPEC-C2 (componente UI nuevo sin AC), SPEC-C3 (response shape cambió sin update spec), SPEC-C4 (reinterpretación AC), SPEC-C5 (exception nueva sin AC), SPEC-W1 (TODO update spec en código), SPEC-W2 (spec menciona algo no en código). Fail con CRITICAL si hay scope creep no documentado.")
# + ac-coverage/deferral-tracker: en iter 1 SIEMPRE (si aplican); en iter≥2 SOLO si mech-check los escaló (el expected ya viene descontado):
Agent(subagent_type: "tycon-deferral-tracker", prompt: "context_file: <path> + story_path, repo_path, modified_files, engram_project — resolver los items `ambiguous` del mech-check. Fail con CRITICAL si deuda no documentada.")
Agent(subagent_type: "tycon-ac-coverage-checker", prompt: "context_file: <path> + story_path, repo_path, modified_files — resolver los items `ambiguous` del mech-check (ACCOV-C1 T-N declarado sin test, ACCOV-C2 AC keyword sin match, ACCOV-C3 test tautológico). Fail con CRITICAL si encuentra gap.")
```

### Habilitación condicional del `tycon-deferral-tracker`

**Post-2026-06-09 esta decisión la toma `pipeline.js mech-check`** (`llm_escalation`) — las
condiciones de abajo quedan como documentación del criterio que el script implementa:

1. **Story tiene bloque `pipelines:`**: leer frontmatter de `story_path`. Si tiene `pipelines:`, advisor APLICA.
2. **Diff tiene tests skipped**: grep en `modified_files` con extensiones de test (`.test.ts(x)`, `.spec.ts(x)`, `Tests.cs`, `Test.cs`, `_test.go`) por patrones `it.skip(`, `xit(`, `describe.skip(`, `test.skip(`, `[Fact(Skip=`, `[Theory(Skip=`. Si encuentra ≥1 match, advisor APLICA.

Si ninguna de las dos condiciones se cumple, **el script no lo pone en `all`** y lo anuncia así:

```
Skipped: tycon-deferral-tracker (story sin bloque `pipelines:` y diff sin `*.skip()`).
```

### Habilitación condicional del `tycon-ac-coverage-checker`

**Post-2026-06-09 esta decisión la toma `pipeline.js mech-check`** (`llm_escalation`) — las
condiciones de abajo quedan como documentación del criterio que el script implementa:

1. **Story tiene tabla `### Tests`** en formato Mary+GOLD (busca `^### Tests$` heading + tabla `| T... |` debajo). Si SÍ → advisor APLICA.
2. **Story tiene `## Acceptance Criteria`** con ≥1 AC declarado (cualquier story Mary+GOLD bien-formada). Si SÍ → advisor APLICA.

Si la story no tiene `### Tests` ni `## Acceptance Criteria` (ej: spike de descubrimiento sin formato GOLD), **el script no lo pone en `all`** y lo anuncia así:

```
Skipped: tycon-ac-coverage-checker (story sin tabla `### Tests` ni `## Acceptance Criteria` — formato no-GOLD).
```

Para stories Mary+GOLD estándar el criterio APLICA. La invocación efectiva: **iter 1
siempre** (juicio ACCOV-C2/C3/C6); **iter≥2** la decide `mech-check` vía el descuento
MECH-2 — si los ACCOV del delta se resolvieron mecánicamente (sin `ambiguous`), el advisor
no corre y los findings confirmados van directo a «Hallazgos».

Para cada advisor, pasar en el prompt:
- `context_file` (INPUT PRIMARIO — digest de story + file list + diff con hunks; evita que cada subagente re-lea todo)
- `story_path` además del context_file **solo** para los que necesitan la story completa (la lista `story_path_para` de la salida de `pipeline.js advisors`: el spec-first del núcleo y los revisores de paquetes con `needsStory`)
- `repo_path`
- `modified_files` (para que audite solo lo cambiado, no todo el repo)
- Path a la guía que lee en runtime (ver cada advisor `.md` en `~/.claude/agent-skills/agents/`)
- **Instrucción explícita**: "Cada finding DEBE citar su rule ID entre corchetes según el catálogo en `~/.claude/tycon-harness/guides/advisor-rules-catalog.md`. Formato: `[<RULE-ID>] <file:line> <descripción>. Fix: <acción>.` Sin rule ID no es un finding válido."

### Story-validator post-implementation — VAL-C5, VAL-C6 y VAL-W15

El `tycon-story-validator` corre en **tres momentos** del pipeline:

1. **«Validar la historia» (pre-implementación)**: valida el spec — VAL-C1, VAL-C2, VAL-C3, VAL-C8, VAL-W1..W14. NO chequea VAL-C5 (no hay código aún).
2. **Revisores, vuelta 1 (post-implementación, este step)**: re-corre con `phase: "post-implementation"` para VAL-C5 (deuda de la propia story en el código), VAL-C6 (tanda `blocked` sin causa) y VAL-W15 (la story no dice lo que se implementó). Corre **siempre**.
3. **Re-loops de Revisores (vuelta 2 en adelante)**: corre **hasta que devuelve dos veredictos limpios seguidos después de implementar**. Desde ahí `pipeline.js advisors`/`smart-reloop` lo saca del set y del `expected` (lo dice en `validador_reloop` y, en `smart-reloop`, en `skipped`) y deja la línea `validador-reloop` en `gates.log`, también cuando decide invocarlo. **No lo lances a mano** si el script lo sacó: es una decisión mecánica, no del orquestador.

   Por qué, medido: después de dos veredictos limpios seguidos, el validador trajo algo nuevo en 2 de 24 lanzamientos, ninguno bloqueante; antes, en 62 de 125. Se sigue invocando si VAL-C5/VAL-C6 encuentran algo sin modelo (`runValidatorChecks`, que corre en cada re-loop), si la conversación no se puede leer, si falta el arnés o el arranque de Revisores, y con `--force-full-reloop`.

   🔴 El descuento lee el renglón `Veredicto:` con que el validador cierra cada informe (`agents/tycon-story-validator.md` §«El último renglón es SIEMPRE el veredicto»). Un informe sin renglón cuenta como «sin veredicto» y **corta la racha**: el validador se vuelve a lanzar.

Prompt template para la corrida post-implementación:

```
Validar la story en {story_path} contra el repo {repo_path} en phase post-implementation.

Files modified/created por la implementación de Story {N}:
- {file1}
- {file2}
- ...

Chequear VAL-C5: scan files for `TODO(Story-{N}-deferral)`, `FIXME: Story {N}`,
`HACK: Story {N}`, `[DEF-{N}-`, `DEFERRED-{N}`, `Story {N} deferred`,
`pendiente Story {N}` patterns. Si encuentra match → CRITICAL.

Excluir tasks/todo.md (cross-ref legítimo) + TODOs que referencian OTRA story
(dependency cruzada documentada).

Chequear VAL-W15: la story dice lo que se implementó (archivos declarados, conteo de
tests contra la tabla y el código, tareas, Dev Agent Record).

Reportar con rule IDs según `~/.claude/tycon-harness/guides/advisor-rules-catalog.md`.
Cerrar el informe con el renglón `Veredicto:` (limpio, o hallazgos con sus reglas y si bloquea).
```

## Esperar resultados

Los 3 subagentes devuelven sus reportes. Cada uno tiene su formato definido en su `.md`.

## Decisiones

- **Si algún advisor falla técnicamente** (timeout, error): registrarlo, continuar con los que sí corrieron. El reporte consolidado en «Hallazgos» va a mostrar qué advisor falló y el usuario decide si proceder o re-correr.

- **A.i — no se saltean advisors a pedido**: si el usuario querría saltear un advisor específico, tiene que modificar el pipeline o pedir al dev que mantiene los advisors que ajuste la regla. No hay flag `--skip-advisor=X` en Camino B.

## Registrar check advisors — SIEMPRE (era sólo autónomo; desde 2026-08-19 es pre-condición de `complete-step reviewers`)

En TODOS los modos (autónomo y HITL). `marker.js complete-step reviewers` **bloquea** si `checks.advisors` no está en verde con provenance `run-check` **de esta iteración** (tras un loop D.i hay que re-correrlo; `--trust-ran` queda como `trust-ran` y no alcanza). Declararlo a mano lo decide la persona («autorizo force-manual»); queda en gates.log.

El check `advisors` mide **completitud del set** (¿corrieron TODOS los advisors esperados?), NO los findings. El status sale del exit code REAL de `pipeline.js check-count` — que lee el log de invocaciones reales (CF-2), no el `--ran` del LLM:

```bash
# run-check ejecuta check-count, captura su exit code REAL y setea el check él mismo
# (provenance=run-check, queda en gates.log — set-check directo es solo excepciones):
node ~/.claude/agent-skills/skills/tycon-pipeline/scripts/marker.js run-check advisors -- \
  node ~/.claude/agent-skills/skills/tycon-pipeline/scripts/pipeline.js check-count \
  --repo <repo_path> --story <story_path> --files <modified_files...>
```

Los archivos van escritos a la vista (`--files src/a.js src/b.js`), o sin `--files`: `check-count` anda igual. Con un
`$(…)` o una variable en el comando, el freno de seguridad no puede leer si da por corridos revisores que el arnés no
vio (eso lo decide la persona), y lo frena.

🔴 Si `advisors` queda `red:...`, el Stop-hook DoD gate bloquea el cierre → el agente corre los advisors faltantes y re-registra. **Los findings (CRITICAL/WARNING) NO ponen este check en rojo** — esos son decisión humana en «Hallazgos» (waive/fix), no loop mecánico. El gate no traba la pausa HITL de «Hallazgos» porque `advisors` ya está `green` (corrieron todos).

## Cierre del step

```bash
node ~/.claude/agent-skills/skills/tycon-pipeline/scripts/marker.js complete-step reviewers   # bloquea sin run-check advisors verde de esta iteración
```

🔴 **La foto de la iteración NO va acá.** Lo revisado es el sello del lanzamiento de la vuelta (`smart-reloop`, o
`advisors` en la primera): los revisores leen esa copia sellada. La foto del aviso `📸` lo copia sola, y su hora no
pasa de la del sello. Lo que edites después de lanzar la vuelta, aunque falte lanzar el último revisor, va a la vuelta
siguiente y «Preparar» lo cuenta como cambio sin revisar: no se arregla moviendo la foto. **No la
repitas después de arreglar**: si la llamás con código editado, se niega o conserva la anterior y lo
deja en `gates.log`. Sólo si el aviso no apareció (foto automática apagada) corré `snapshot-iter N`
— antes de tocar código. Una llamada de más pisa las fotos automáticas de la corrida.

## Output de este step

- Reportes individuales de cada advisor (formato markdown definido en cada agent `.md`)
- Metadata: tiempo total, advisor que corrió, advisor que falló

Pasar a «Hallazgos» (`step-09-findings.md`) para consolidar. Si después de «Hallazgos» se aplican arreglos de código, se vuelve acá: ver «Otra vuelta» abajo.

---

## Otra vuelta (vuelta 2 en adelante)

Es la vuelta N de este mismo paso. `pipeline.js next` la pide («Revisores, vuelta N») sólo cuando hay ediciones de código posteriores al último cierre de los revisores con «Hallazgos» ya cerrado, y nombra esos archivos («Falta revisar lo cambiado después de los revisores: …»). Cada vuelta cierra igual: `marker.js run-check advisors -- pipeline.js check-count …` y `marker.js complete-step reviewers` (el marcador cuenta las vueltas).

Lo que cambió adentro de un archivo de código (`.js`, `.ts`, `.tsx`, `.cs`) lo decide `lib/change-kind.js` contra el sello de la última vuelta cerrada, con la regla de `lib/review-change-policy.js`:
- **sólo comentarios o espacios** no pide otra vuelta; una directiva (`eslint-disable`, `@ts-ignore`) que cambia o se mueve, sí;
- **sólo textos** (una cadena, una plantilla, el texto de JSX) pide la **vuelta chica**: `smart-reloop` devuelve sólo el revisor de seguridad (`mode: "small-round"`), pasa el tope sin vuelta extra ni firma y no pide la nota de repensar. Una cadena puede ser una consulta o una ruta: alguien la mira;
- **código**, o cualquier duda, pide la vuelta de siempre; pasado el tope, la vuelta extra con la firma del dueño, o «Preparar el pull request» da los comandos para volver a lo revisado o llevarlo a una historia de arreglo.

Que los textos lleven la vuelta chica, o ninguna, lo decide el dueño: es una línea de `lib/review-change-policy.js`.

Una prueba o un texto no piden otra vuelta: lo decide `lib/reloop-code.js`. Una prueba es lo que `isTestPath` (`lib/atdd-order.js`) reconoce en la ruta desde la raíz de su repo (la carpeta con `.git` más cercana): `*.test.ts`, `*.spec.ts`, `test_*.py`, `*Tests.cs`, el código dentro de una carpeta de pruebas. Un texto es lo que no es código (un `.md`, un `.json`). Un guion de medición o de evidencia, en una carpeta `tasks/medicion-<x>/` o `tasks/evidencia-<x>/` de la raíz del repo, tampoco: no es código del producto, salvo que el producto use su carpeta (la nombra código que no es una prueba ni otro guion de medición, o un `package.json`), y entonces sí pide. Un archivo sin raíz de repo cuenta como código: ante la duda, se revisa. Con un arreglo de código y uno de prueba, la vuelta mira el de código. El re-loop reducido (`smart-reloop`) usa la misma regla: un delta de sólo pruebas no repite revisores. Una vuelta sin código se cierra sola, también pasado el tope: sin revisores, sin firma y sin nota de repensar. «Sin código» se mide también por el contenido: `smart-reloop` compara lo que hay con la copia que leyeron los revisores de la última vuelta, así que el código que entró ya guardado (un `git merge` de otra historia) vuelve a ellos aunque ninguna edición anotada lo diga, y lo avisa. Lo que trajo main en archivos que la rama no toca no cuenta; si no se pudo comparar, vuelve el set completo, con el motivo. Tampoco se cierra sola con algo que cuenta siempre aunque no sea código (`cuentaSiempre` de `lib/reloop-code.js`): una instrucción para un agente (skills, agents, steps, guides, un CLAUDE.md o AGENTS.md; una prueba que vive en una de esas carpetas, como `src/hooks/useX.test.ts`, sigue siendo una prueba), una imagen que compara una prueba visual, lo sensible. «Preparar el pull request» usa el mismo lector y, de lo que el re-loop no revisa, perdona sólo lo que no se ejecuta: una prueba del proyecto, una imagen suelta, y la guía, el informe o una imagen de la historia en su carpeta qa, fuera de una carpeta que la app sirve o compila. Lo demás (una nota suelta, la configuración, el estado del sprint, la historia) sigue sus reglas de papeleo.

**La segunda vuelta espera a la revisión a fondo.** Si ya se sabe que corre (el portón lo dijo, o ya se lanzó),
`smart-reloop` y `advisors` no devuelven el set de la vuelta 2 hasta que su resultado esté anotado: salen con 3 y dicen
qué falta (lanzarla, esperar su resultado o relanzarla). Lo que encuentre se arregla junto con lo de la vuelta 1, y la
vuelta 2 mira todo de una vez. Mientras tanto se arregla lo que ya se sabe; esperar no gasta la vuelta ni pide firma. La
vuelta 1 sale siempre sin esperar. Con el lanzamiento temprano apagado, la vuelta 2 espera sólo si ya se lanzó. Una vuelta
que no lanza revisores (la vuelta sin código) no espera.

La decisión queda escrita en el marcador (`otraVuelta`: la vuelta, los archivos y desde cuándo) en cada cambio y cada cierre de paso, y el cartel la lee: dice «falta revisar lo cambiado después de los revisores (vuelta N, M archivos)» y cuenta los minutos desde el primer cambio sin revisar.

**Objetivo**: cerrar el loop posterior a «Hallazgos» — si la decisión del usuario (o el auto-flow)
resultó en **fixes de código aplicados**, el diff que los advisors auditaron ya no es el
diff actual. NO se avanza a «Probar en vivo» / «Preparar el pull request» con auditoría vieja.

### Decisión (automática, sin preguntar)

```
si se aplicaron fixes de código tras «Hallazgos»:
  → volver a este paso (Revisores) con iteration: N+1, usando:
    node ~/.claude/agent-skills/skills/tycon-pipeline/scripts/pipeline.js smart-reloop \
      --iter N+1 --repo <repo_path> --story <story_path> --files <modified_files...>
  (el delta cubre re-ediciones vía fileEvents — escritos por on-edit.js desde
   2026-06-11 — con fallback por mtime de filesystem para markers sin fileEvents;
   los --files se VALIDAN: paths fantasma → abort exit 2, corregir el quoting.
   --force-full-reloop si se sospecha regresión silenciosa.
   🔴 APLICAR `reloop_model_hints` del output: pasar `model: <hint>` a cada
   Agent() — única excepción: el delta toca specs. Ver SKILL.md "Model hints".
   Con `reviewer_models` en el output (la organización), pasar su `model` a cada
   Agent(); si el delta toca specs, su `first_round` (ya recortado al techo).)
si NO hubo cambios de código:
  → continuar a «Probar en vivo» (`step-10-live-check.md`).
```

**Condición de exit del loop**: cero fixes nuevos en la iteración, O CRITICAL residuales
waiveados explícitamente por el user (con razón registrada — `had_override: true`), O el tope de vueltas.

**El tope de vueltas** (`review.max_rounds`: 3 de fábrica, el mismo para la revisión del plan y la del código; la
organización lo cambia en el sitio, en Configuración; el repo, en `.tycon/advisors.yaml` commiteado; no hay ajuste por
máquina: un `review-max-rounds.json` viejo se ignora y se dice una vez). Una vuelta es un número de
iteración que llegó a lanzar revisores: pedir dos veces el set de la misma vuelta, sin lanzarla, no suma, y una vuelta
sin revisores que lanzar (la vuelta sin código, que se cierra sola) tampoco. Una vuelta extra ya autorizada que no
lanzó a ningún revisor se vuelve a pedir con el mismo número, sin otra firma, aunque el código haya cambiado; con un solo
revisor lanzado, ya cuenta. Más allá del tope, `smart-reloop` no devuelve el set y dice qué quedó abierto:
- **un crítico de seguridad o de datos** (reglas SEC, TENANT, AUTH, NEXTSEC, SIGNALR-C, MIGRATION, DRIZZLE, y las que
  sume la organización; también si lo confirmó el pase adversarial): lo decide una persona. Mostrale el resumen y,
  sin preguntarle antes, corré solo lo que recomendás: una vuelta más (`smart-reloop … --extra-round --approved-by
  "<el dueño>"`) o eximirlo (`marker.js waive-critical`). Su cuadro o su ventana es la pregunta: «Sí» lo hace; con
  «No», preguntale por el otro. La vuelta extra la firma el dueño; ausente, la coordinadora designada, por delegación.
  Eximir el crítico sigue siendo de una persona.
  **Sólo en Windows**, antes del comando: `node ~/.claude/tycon-harness/scripts/lib/owner-decisions.js show extra-round -- smart-reloop … --extra-round --approved-by
  "<el dueño>"` (o `show critical-waiver -- waive-critical …`). Si imprime un cuadro, mostralo tal cual y, con el click,
  corré una sola vez el comando que dice; si no, el de siempre. En Mac y Linux no se usa.
  Sin eso, `complete-step prepare-commit` no cierra.
- **lo demás** queda como deuda visible y el recorrido sigue sin otra vuelta: en `findings.json` con
  `"disposition": "deferred"` y `"deuda": "tope"` (`write-findings`), después `write-followups`. Si después de la
  última vuelta cambió algo que «Preparar» frena, la deuda no lo cubre: `smart-reloop` lo dice y da los pasos de la
  vuelta extra, igual que «Preparar».
- **nada**: con `findings.json` leído y nada abierto, no frena. Sale 0, sin revisores (`"mode": "cap-nothing-open"`),
  y dice que sigas con «Probar en vivo». Sin `findings.json`, o sin poder leerlo, no es «nada»: frena como antes.

**El validador de stories en el re-loop**: `smart-reloop` lo saca
del set cuando ya devolvió **dos veredictos limpios seguidos** después de implementar; lo dice en
`validador_reloop` y en `skipped`, y deja la línea `validador-reloop` en `gates.log` también cuando
decide invocarlo. No lo agregues a mano: si los chequeos sin modelo de VAL-C5/VAL-C6 encuentran algo,
o no se pueden leer sus veredictos, el script ya lo deja adentro. Con `--force-full-reloop` corre siempre.

### La tercera vuelta: repensar el enfoque antes de seguir arreglando

Desde la **tercera vuelta** de revisores (`--iter 3`, o sea después de dos re-loops) `smart-reloop` no devuelve el set
mientras la ejecución no tenga la nota de esa vuelta; sale con código distinto de cero, dice qué hallazgos volvieron en las
vueltas anteriores y cuál es el comando. Vale también con `--force-full-reloop`. Cada vuelta siguiente (4, 5…) pide su
propia nota: la de la vuelta anterior no sirve. Las vueltas 1 y 2 siguen como siempre. Pedir otra vez una vuelta que ya se sirvió cuenta como una vuelta nueva (vale la mayor entre la declarada, el marcador y la última servida + 1), y el freno es de las corridas del pipeline: sin corrida (ni story en el marcador ni `--story` con carpeta de corrida) las vueltas 1 y 2 pasan como siempre y desde la 3 frena, porque no hay vueltas que contar. Corre después de las validaciones propias del comando (un `--story` inexistente da su error de siempre).

**Repensar** no es arreglar el próximo hallazgo: es parar y mirar por qué vuelven. Si los mismos hallazgos reaparecen
vuelta tras vuelta, el problema suele estar en el enfoque (o en la story), no en cada parche. La nota la escribe el agente,
no hay interrupción a una persona:

```
node ~/.claude/agent-skills/skills/tycon-pipeline/scripts/marker.js rethink --iter N \
  --repeated "<qué hallazgos volvieron en las vueltas anteriores>" \
  (--change "<qué cambia del enfoque>" | --keep "<por qué el enfoque sigue igual>") \
  [--story-change "<qué cambia de la story>"]
```

- `--repeated` y uno de `--change` / `--keep` son obligatorios; cada campo pide al menos 40 caracteres. Una nota vacía o
  corta se rechaza con el motivo.
- Si hace falta cambiar la story, **la story va primero** (con su registro de cambios) y la nota lo dice en `--story-change`.
- La nota queda en `<corrida>/rethink/iter-N.json`, con su hora. `write-findings` la suma al informe de «Hallazgos» junto
  con la cantidad de vueltas, y el archivo de la retrospectiva la lleva como `rethink_notes`: una story con notas es una
  story que no convergió.

### Al salir del loop: ¿el verde de la suite completa sigue midiendo ESTE código?

Antes de continuar a «Probar en vivo», correr (barato — ~50ms, no ejecuta ningún test):

```
node ~/.claude/agent-skills/skills/tycon-pipeline/scripts/lib/suite-freshness.js check <repo_path>
```

- **exit 0 (FRESCO)** → el verde de la suite completa midió exactamente el código actual → continuar a «Probar en
  vivo». Pasa cuando «Correr las pruebas» no pudo filtrar y corrió entero, sin arreglos después.
- **exit 5 (STALE)** → el verde fue con filtro («Correr las pruebas» con `--touched`: el caso común) o hubo cambios de
  código desde ese verde: correr `test-gate.sh <repo_path> <story_path>` **sin `--touched`, UNA vez** (anunciando "suite
  completa, ~90s") y seguir con su resultado. Ésta ES la ejecución de la suite completa del pipeline
  (`test-execution-discipline.md` regla 2), con el código final: se paga una sola vez al converger, NUNCA una por
  iteración. «Preparar el pull request» no cierra mientras la constancia siga siendo la filtrada.
- **exit 6 (SIN DATOS)** → artefacto viejo (sin `code_state`), un freno, o repo sin git:
  avisar en una línea y continuar — el DoD checker («Probar en vivo») sigue de red, como hasta ahora.

**Por qué acá y no en cada iteración**: en una story que itera varias veces, el verde de «Correr las pruebas»
queda describiendo un código que ya no existe, y sin este chequeo lo detecta recién el DoD checker —
la segunda corrida completa hace falta igual, pero tarde y de casualidad. Chequear al SALIR del loop adelanta la
detección sin agregar corridas respecto de lo que ya pasaba, y el hash por contenido (index +
working tree) hace que commitear la story NO dispare un stale falso.

**La foto de cada iteración es el sello del lanzamiento de la vuelta** (`smart-reloop`, o `advisors` en la primera),
y el arnés la copia solo (aviso `📸`) — es lo que habilita el smart-reloop de la iteración siguiente. Lo editado
después de lanzar la vuelta va a la siguiente. La foto del pedido y el ok de guardar no cuentan la historia de la
corrida, su guía del tester ni su `sprint-status.yaml` (por su ruta exacta): en `specs/` o en una carpeta oculta
(`.specs/`) es lo mismo, y un cambio de la historia después de «Preparar» no frena el commit. **No la repitas después de
arreglar**: si la llamás con código editado, se niega o conserva la anterior y lo deja en `gates.log`.
Sólo si el aviso no apareció (foto automática apagada) corré `snapshot-iter N` — antes de tocar código.

🔴 **Por qué el momento importa**: la foto es el estado AUDITADO, y el delta
de iter N+1 es "qué cambió desde esa foto". Si se fecha DESPUÉS de los arreglos, los arreglos quedan
adentro → el delta sale VACÍO → "todo skip por surface" → `--force-full-reloop` (el set completo, el
caso más caro). Y una llamada manual con código editado en el medio pisa la foto automática: los
revisores que miran ese código se saltean. Si `smart-reloop` devuelve
`suspect_empty_delta: true`, no saltes a force-full a ciegas; si además trae `suspect_late_snapshot:
true`, el delta ya se recalculó cortando por el último lanzamiento de revisores y esta vuelta incluye
lo que la foto había tapado.

🔴 **Cerrá la CLASE, no el síntoma (regla D.i.2)**: si un advisor reportó un finding de clase (mismo
hazard en varios sitios), aplicá TODOS los fixes de la clase en ESTA iteración antes de re-loopear — no
fixees el primer sitio y re-loopees, porque el advisor re-descubre el próximo sitio en la iteración
siguiente (whack-a-mole). Ver SKILL.md §D.i.2.

### Relación con la pre-condición de «Preparar el pull request» (regla D.i)

La misma lógica GOTO vive como **pre-condición de último recurso en `step-11-prepare-commit.md`**
(`diff_at_last_step_06 != diff_now` → STOP + volver a Revisores con iteration N+1). Esta sección es la
referencia del flujo; la pre-condición de «Preparar el pull request» atrapa el caso en que esta vuelta se haya
salteado por inferencia: sin ella, «Preparar el pull request» arranca sin re-auditar los fixes hechos después de los revisores.
