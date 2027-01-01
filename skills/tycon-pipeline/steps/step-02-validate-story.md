# Validar la historia

**Objetivo**: invocar el advisor `tycon-story-validator` sobre el path del story que el user pasó. Reportar issues. Si hay CRITICAL, pausar antes de seguir.

## Inputs

- `story_path`: path absoluto al archivo `.md` del story
- `repo_path`: path del repo donde se va a implementar (para verificar archivos referenciados)

## Pre-check — Review Follow-ups abiertos de una corrida previa (adopción BMAD 2026-07-02)

Antes de PROCESAR el reporte del validator (o antes de lanzarlo, si no hubo fan-out — con
fan-out el validator ya está en vuelo desde el Arranque), chequear si la story tiene review follow-ups de advisors sin resolver de una
ejecución anterior (típico si un pipeline previo murió después de Hallazgos con un CRITICAL waived o
WARNINGs abiertos). Es el gancho de detección del ciclo dev↔review-en-el-artefacto que adopta
`bmad-dev-story` (su tercer paso detecta la sección "Review Follow-ups (AI)" y **prioriza resolverla
antes que tasks nuevas**).

```bash
node ~/.claude/agent-skills/skills/tycon-pipeline/scripts/pipeline.js followups-status --story <story_path>
```

- **exit 0** → nada frena; seguir normal. Con `noted > 0`, decirlo en una línea («la historia trae {noted} aviso(s)
  anotado(s) de una vuelta anterior») y seguir: no se pregunta por ellos ni se arreglan ahora.
- **exit 3 / `blocking > 0`** → ANUNCIAR al user los que traen `blocks: true`, y sólo ésos: *"Esta story tiene {blocking}
  review follow-up(s) de advisors sin resolver de una corrida previa: {items}. Los priorizamos antes de re-implementar
  (regla de bmad-dev-story: los follow-ups de revisión van antes que las tareas nuevas)."* El dev decide: resolverlos primero (marcar `[x]` al arreglar
  cada uno en el código) o waivearlos explícitamente. NO arrancar coding nuevo ignorándolos.

Frenan un crítico sin tildar (también eximido) y un aviso de seguridad, de quién ve qué dato o de producción; ante la
duda (un aviso anotado sin su marca), también. Lo decide el comando, no quien lo lee.

## Acción

**🔀 Fan-out del arranque (2026-07-30)**: los subagentes de este step se lanzan en background
**al principio del Arranque** (después de emitir el aviso de trabajo y resolver lo que su acción pregunte — ver `step-01-start.md`
§Fan-out), y el Arranque completa inline mientras corren. Este step es entonces el **JOIN**: al llegar la
notificación del validator (y de los revisores de validación de los paquetes, si aplican), se procesan los reportes y las
decisiones de abajo. La reversión si acá se decide cancelar: cerrar el registro de horas (`work-signal stop`; si la
integración devuelve una acción, con descripción `[cancelado]`) y devolver el WI de ADO a su estado previo (los side-effects del Arranque
ya corrieron — mismo tratamiento que una cancelación en «Armar el plan»). Si por cualquier razón el
fan-out no ocurrió (partes del Arranque salteadas, orden secuencial), lanzar los subagentes acá como siempre.

1. Correr antes `pipeline.js validators` (punto 2): si su `validadores` no trae `tycon-story-validator`, la historia
   no cambió desde su última validación verde y este punto no se hace (ver `validacion_previa` en el punto 2).
   Si lo trae, leer las reglas de la organización (el validador no corre comandos: se las pasa el pedido):
   ```bash
   node ~/.claude/agent-skills/skills/tycon-pipeline/scripts/pipeline.js org-rules --story {story_path}
   ```
   e invocar el subagente `tycon-story-validator` usando la tool `Agent`, con `test_names`, `screen_test`, el veredicto
   de pantalla (`screen`: `ui` y `why`) y la ruta de la guía de historias (`story_format`, absoluta; el validador no
   corre comandos y con `~` adivina la carpeta personal) en el pedido. El veredicto lo calcula el mismo detector que los
   controles del cierre: el validador no lo deduce por su cuenta. Si `screen` es `null`, sacá del pedido la frase de la
   pantalla: el validador lo dice y no exige la fila de prueba de pantalla.
   Si `story_format` es `null`, sacá del pedido la frase «La guía de historias está en …»: el validador la busca solo y
   lo dice si no la encuentra.
   Si `notas_paquete` del punto 2 trae `tycon-story-validator`, ese texto va al final del pedido, tal cual: son las
   notas de los paquetes activos para el validador, que en este paso no recibe el contexto de una vuelta.
   ```
   Agent(
     subagent_type: "tycon-story-validator",
     prompt: "Validar la story en {story_path} contra el repo {repo_path}. La guía de historias está en {story_format}. Reglas de la organización: test_names={test_names}, screen_test={screen_test}. La historia tiene pantalla según el arnés: {sí|no} ({screen.why}). Retornar reporte estructurado con severity CRITICAL/WARNING/OK por cada item del checklist Mary+GOLD.\n\n{notas_paquete['tycon-story-validator'], si viene}"
   )
   ```
   **Con modo de trabajo**, la salida de `validators` (punto 2) trae `validador`: con `disponible: true`, pasar
   `model: "{validador.modelo}"` y `effort: "{validador.effort}"` a ese `Agent`. Con `disponible` en otro texto («no
   disponible en Codex»), se lanza como siempre. Sin `validador` en la salida, como siempre.

2. **Los revisores de validación de los paquetes** (lo decide el comando; el núcleo no nombra a
   ningún revisor de paquete):
   ```bash
   node ~/.claude/agent-skills/skills/tycon-pipeline/scripts/pipeline.js validators --story {story_path} --repo {repo_path}
   ```
   Devuelve `validadores` (el validador de stories + los del grupo `validacion` de los paquetes
   activos cuya condición se cumple — hoy, con el paquete `clients` instalado, el revisor de plugins
   hermanos en toda story de backend: la story nombra `.cs`, o el repo tiene `*.csproj`/`*Plugin.cs`)
   y `lanzamientos`: por cada uno, `agente`, `prompt` ya rendido con los paths, `modelo` y `nota`.
   Invocar CADA lanzamiento **en el mismo mensaje paralelo** que el validador, tal cual viene:
   ```
   Agent(
     subagent_type: "{lanzamiento.agente}",
     model: "{lanzamiento.modelo}",
     effort: "{lanzamiento.effort}",   ← sólo si el lanzamiento lo trae (corrida con modo de trabajo)
     prompt: "{lanzamiento.prompt}"
   )
   ```
   - `notas_paquete` en la salida: `{ <revisor>: <texto> }`, las notas de los paquetes activos para el validador del
     núcleo, que va al final de su pedido (punto 1). Las del revisor adversarial de la historia ya vienen dentro del
     `prompt` de su lanzamiento.
   - `packs: []` en la salida = ningún paquete ACTIVO: corre sólo el validador, y eso se DICE en el anuncio
     con el motivo que trae `packs_nota` (que el equipo corra sin su paquete se ve en la primera corrida, no
     al mes). Son dos cosas distintas y la nota dice cuál: «ningún paquete instalado en <carpeta>», o «N
     paquetes instalados (…) y ninguno activo: packs.default es none y el repo no declara packs:» — lo
     segundo es una máquina del equipo SIN su perfil, no
     una máquina sin paquetes; el anuncio lo dice tal cual, nunca «no hay paquetes instalados».
   - Exit ≠ 0 = un paquete roto, o uno que el repo nombra en `packs:` y no está instalado: el comando
     dice archivo, revisor y motivo. **Se frena el paso**; no se «sigue sin él».
   - `tycon-story-validator` (`VAL-C8`) chequea que la sección «Patrón de referencia verificado»
     exista y que las anclas resuelvan; el revisor de validación del paquete confirma la semántica
     (el patrón citado está realmente en el código hermano, no es un "(asumo)"). Los dos gates juntos
     cierran el loop: una story de backend no avanza con un patrón asumido.

   - **`dependencias_de_pruebas`**: la misma salida trae lo que las pruebas de la story necesitan y el
     proyecto no declara —el proveedor de cobertura de vitest que exige el portón, `@playwright/test`, `@types/node` y
     `node` en `compilerOptions.types`, los paquetes `@scope/nombre` que la story nombra—, cada uno con `paquete`,
     `herramienta`, `motivo`, `caso` y `donde`. Lo calcula un programa, no el validador. Cada faltante se suma al reporte del
     paso como **`VAL-W18`** (WARNING: pausa como cualquier WARNING fuera de la whitelist, no bloquea). Una entrada
     `no_medido` («no medido: <archivo>, <motivo>») se muestra igual: es «no pude mirar», nunca «está todo». Lista
     vacía = no falta nada.

   - **`servicio_real`** (sólo si avisa): las pruebas de la story simulan un servicio de afuera y ninguna va contra el
     real. Lo calcula un programa, no el validador, y llega aunque `validadores` venga vacío. Se suma al reporte del paso como **`VAL-W21`** con su texto tal cual
     (WARNING: pausa como cualquier WARNING fuera de la whitelist, no bloquea). Es una pregunta para la persona: no la
     contestes vos. Se apaga con una prueba contra el servicio real o su sandbox, o con una línea
     `sin-servicio-real: <por qué>` en la story.

   - **`archivos_deprecados`**: los archivos de `files_to_modify`/`files_to_create` que el repo declara deprecados
     (`archivo`, `lista`, `nivel`, `motivo`, `frena`). Lo calcula un programa: se le pasa al validador en el pedido, tal
     cual («Archivos deprecados de la historia: {lista JSON}»), y él reporta **`VAL-C9`** (CRITICAL) por cada uno con
     `frena: true`. Lista vacía = la historia no toca nada deprecado; se dice igual en el pedido.

   - **`validacion_previa`**: si la historia no cambió desde su última validación verde (la constancia de
     `validation-record`, con la misma huella que la revisión previa: el estado y el Change Log no cuentan), los
     validadores que ya corrieron salen de `validadores` y de `lanzamientos`, y `omitidos` los nombra. No se lanzan:
     anotar en el log del paso la `linea` y decirla en el anuncio. Si `validadores` queda vacío, el paso no espera
     ningún reporte y sigue a «Armar el plan». Con la historia cambiada (`stale`), en rojo o sin constancia
     (`none`), se valida como siempre. La excepción es `por-revalidar`: la historia cambió sólo en lo técnico (las
     pruebas, las tareas, las notas de desarrollo o la lista de archivos del encabezado) después de una revisión del
     plan rechazada. Ahí no se vuelve a validar: la revalida la vuelta siguiente de la revisión del plan, que ve el
     cambio (`lib/story-revalidation.js`).

   - **La revisión adversarial previa** (el revisor de historias): la decide
     `pipeline.js story-review-gate --story {story_path}`, y `validators` ya la suma como un lanzamiento más cuando el
     portón dice que corre (riesgo NORMAL y sin constancia vigente: la historia se escribió sin `tycon-create-story`,
     cambió después de la revisión, o la constancia es `no-medido`). Sale en el mismo mensaje paralelo que el
     validador, con el `modelo` que trae. Con constancia vigente no se lanza nada: anotar en el log del paso la `linea`
     del portón («revisión previa vigente: <resultado>, <N> hallazgos, <modelo>»). Lo mismo con `por-revalidar` («revisión
     previa a revalidar por la vuelta del plan»): no se lanza. Con riesgo bajo, registrar el
     salteo con su motivo (`story-review-record --result saltado --reason …`). Apagada (`TYCON_STORY_REVIEW=0`, que pide
     la firma `escape:TYCON_STORY_REVIEW` de la persona), el salteo lo anota su lector: no se registra a mano.

3. Recibir los reportes de los subagentes.

   **El revisor de historias**, si corrió: sus hallazgos se procesan después de los del validador (un duplicado exacto
   de un `VAL-*` se descarta). Lo que la historia o el repo ya resuelven se corrige en la historia, sin preguntar, con
   una línea de `## Change Log` por hallazgo (`Revisión adversarial previa (SADV-xx): <qué se cambió>`); si toca un
   criterio o una prueba, la tabla de pruebas y los conteos van juntos. Un CRITICAL que no se puede corregir sin decidir
   lleva **una sola pregunta**: la que desbloquea, en llano, con qué choca y qué pasa con cada opción, y la recomendada;
   el resto se resuelve con la respuesta. Con modo autónomo y coordinadora, la pregunta va a quien aprueba. Después,
   `pipeline.js story-review-record --story {story_path} --result <limpio|corregido|preguntado|pendiente> --findings
   '<lista>' --model <modelo> --model-reason "<…>" --risk <…> --tokens <…> --duration-ms <…>` (tokens y duración del
   resultado del lanzamiento; sin ellos, se omiten y la constancia dice `medido: false`). Un revisor que murió o no
   contestó lo pedido es `--result no-medido`: se dice en una línea y la próxima corrida lo relanza. El revisor no se
   relanza en esta corrida. **Si las correcciones cambiaron criterios o pruebas, se vuelve a correr el validador sobre
   la historia corregida** (el mismo bucle de «arreglar» de abajo); la revisión no se repite.

   **Cost tiering**: el `modelo` de cada lanzamiento viene del manifiesto del paquete (para el
   revisor de hermanos, el nivel equilibrado de base: medido, con el potente era el spawn
   más caro del pre-flight, 2× potente ≈ 200K tokens para confirmar anclas que VAL-C8 ya resolvía).
   La única excepción para pasar el potente explícito (`model: "opus"`) viene en su `nota` (la story NO tiene
   sección «Patrón de referencia verificado» o sus anclas son dudosas/nuevas) — anunciarlo.

4. Los reportes de los subagentes YA llegan como resumen ejecutivo (su formato vive en la
   definición de cada agente — §"Cómo se devuelve un reporte" — y en la regla madre de comunicación
   del `CLAUDE.md`): **NO re-transcribirlos ni expandirlos**. Al chat va la conclusión en llano;
   el detalle queda a pedido.

## Decisiones

- **Si hay CRITICAL** (del validador de stories **o** de cualquier revisor de validación de un paquete): pausar. Decir al usuario: "la story tiene {N} issues CRITICAL — típicamente archivos/paths referenciados que no existen (`VAL-C1`), o la sección 'Patrón de referencia verificado' ausente / con anclas que no resuelven / basada en una asunción (`VAL-C8`), o un patrón hermano citado que no está realmente ahí (`XPAT-C1`/`XPAT-C3`). ¿Querés corregir la story antes de seguir o hacer override y proceder?"
  - Si el usuario pide corregir → bloquear el pipeline hasta que actualice la story y re-ejecute.
  - 🔴 **`VAL-C8` / `XPAT-C1` / `XPAT-C3` no se deberían waiver a la ligera**: significan que la story de backend no nace anclada a un patrón hermano verificado — la condición de la que sale un fix inventado. El camino correcto es corregir la story (abrir los archivos hermanos, citar el patrón real). Un override acá debe quedar registrado con justificación explícita del usuario en el pipeline log.
  - Si el usuario hace override → continuar a «Armar el plan» con nota explícita en el pipeline log.

- **Si hay `VAL-W17`** (un criterio pide algo que el código ya hace): se trata antes que los demás warnings, porque
  puede volverlos irrelevantes. PAUSAR y mostrarle a la persona, en llano, cada criterio con el `archivo:línea` y lo
  que el código ya hace ahí (tal como lo trae el reporte, sin agregar ni sacar), y preguntar:
  ```
  Parte de lo que pide la historia ya lo hace el código:
  - Criterio {N}: ya lo hace {archivo}:{línea} — {qué hace}. {Entero | En parte: falta …}

  ¿Cómo seguimos?
  (a) Seguir igual: la historia queda como está
  (b) Ajustar la historia: saco o reescribo esos criterios y la vuelvo a validar
  (c) Descartar la historia: no hay nada que hacer
  ```
  - **(a) Seguir igual** → anotar `val_w17_acknowledged: <criterios>` en el log del paso y seguir con los demás warnings.
  - **(b) Ajustar** → reescribir los criterios con la persona, guardar la story y re-correr el validador.
  - **(c) Descartar** → `marker.js update-story-status <spec> abandoned`, el motivo en el Change Log de la story
    («el código ya lo hace: {archivo}:{línea}»), y terminar el pipeline (con la reversión de las partes del arranque de arriba).
  Con modo autónomo y coordinadora, la pregunta va a quien aprueba (la coordinadora), no se decide sola.

- **Si hay WARNING (sin CRITICAL)**: chequear primero la **whitelist de formato cosmético**: si TODOS los warnings son `VAL-W1` (frontmatter incompleto no-contractual), `VAL-W2` o `VAL-W9` (reglas de formato puro) → el pipeline **AUTO-CONTINÚA** a «Armar el plan» sin pausa, registrando `warnings_acknowledged: <lista de rule IDs>` en el log del step y listándolos en el anuncio al usuario. Si hay CUALQUIER warning fuera de la whitelist → PAUSAR y preguntar al usuario:
  Si lo que se pregunta es una decisión importante (cambia el alcance o el diseño de la story, o adopta o descarta una
  idea: la lista del bloque de estilo), la plantilla lleva su forma: la recomendación primero, el contexto y, por
  opción, lo que gana y lo que cuesta. Si no lo es, van sólo la recomendación y las opciones.
  ```
  Recomiendo {la opción}: {por qué, en una línea}.

  La story tiene {N} warnings (no bloquean implementación pero afectan calidad/formato Mary+GOLD):

  {listar warnings con su rule ID y descripción breve, máximo 1 línea cada uno}

  {decisión importante: el contexto — qué choca y por qué se pregunta}

  ¿Cómo procedemos?
  (a) Arreglar los warnings antes de implementar (re-escribir la story al formato canónico) — {gana: … · cuesta: …}
  (b) Continuar a «Armar el plan» sin arreglar (los warnings quedan registrados en el log del pipeline) — {gana: … · cuesta: …}
  (c) Cancelar el pipeline
  ```

  Respuestas:
  - **(a) Arreglar** → arreglar la story (con base en la guía `story-format.md` y los rule IDs `VAL-W*` reportados), guardar el archivo, y re-correr el validator. Si después del fix queda OK → continuar a «Armar el plan». Si quedan warnings residuales → volver a preguntar.
  - **(b) Continuar** → registrar `warnings_acknowledged: true` y la lista de rule IDs en el pipeline log, continuar a «Armar el plan».
  - **(c) Cancelar** → terminar pipeline.

- **Si todo OK**: proceder sin interrupciones.

- **La constancia de la validación**: con los reportes procesados y la historia ya en su versión final (después de
  cualquier arreglo y su nueva validación), anotarla: `pipeline.js validation-record --story {story_path} --result
  <verde | rojo> --validators <los validadores que corrieron, separados por coma>`. Verde = ningún CRITICAL sin
  resolver; un override de un CRITICAL es rojo. La próxima corrida sobre la misma historia sin cambios no los vuelve a
  lanzar.

## Edge cases

- Si el story no tiene frontmatter válido: el validator reporta un CRITICAL específico. Tratar como caso "corregir antes de seguir".
- Si el repo_path no se puede determinar: preguntar al usuario. No asumir `cwd`.

## Output de este step

- Path al reporte completo (puede guardarse en `.advisors/pipeline-runs/<clave>-<sello>/step-01-validator.md`).
- Flag `should_continue: true|false`.
- Flag `warnings_acknowledged: true|false` (opción b en el branch WARNING, o auto-continue por whitelist cosmética — en ese caso con la lista de rule IDs).
- Flag `story_was_fixed: true|false` (solo si se eligió opción a y el fix se completó in-line).

Pasar a «Armar el plan» solo si `should_continue: true`.

## Cierre del step

```bash
node ~/.claude/agent-skills/skills/tycon-pipeline/scripts/marker.js complete-step validate-story
```
