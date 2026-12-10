# T-737 — plan: que el commit que sólo suma la constancia no vuelva a correr toda la CI

Estado: plan para decidir, sin código, revisado por Fable (versión 2). Cambia la CI del repo público: lo decide la
coordinadora de la Mac mini.

**Lo que se gana, medido por Fable:** de 145 commits que sólo sumaron una constancia en los últimos 4 días, 93 (64 %)
habrían ido por el camino corto: cada uno ahorra ~10-25 min de reloj y ~60 de máquina. Los demás no califican, sobre
todo porque la corrida anterior quedó cancelada al empujar la constancia encima.

## Qué pasa hoy (medido el 9/12)

- La firma del dueño la exige el paso 9 (`repo-lint`) de `scripts/ci/public-ci.sh`, que corre `run-base-controls.sh run`
  de la BASE. Ese paso vive en la parte `checks` de la matriz. El paso 7b (`controls-bench-base`) también puede pedirla
  (un freno que se afloja).
- Un pedido corre 8 partes a la vez: `checks` (5-7 min), `controls-bench` (7-10), `controls-bench-base` (~10) y
  `suites-1..5-of-5` (3-16 cada una). De reloj, 10-30 min; de máquina, ~60-80 min.
- Las reglas de `main` exigen un solo chequeo, `public-ci` (de la app de la CI de la plataforma), y la rama tiene cola de merge.
  La cola corre todo de nuevo (también Windows y el piso del instalador) sobre el pedido mezclado con lo de adelante.
- Quién lee la carpeta de las constancias en la CI: `run-base-controls.sh` (y lo que lanza: el pre-commit, el portón
  `tycon-ci-gate.js`, `spanish-names.js`), todo dentro del paso 9, y `bench-against-base.js` (paso 7b). Las suites que
  nombran esa carpeta arman sus propios repos de prueba; ninguna lee las constancias reales del repo.

## La propuesta

**1. La matriz queda fija, como hoy; cada parte que se puede heredar decide en su primer paso** (cambio por Fable:
una matriz armada por un trabajo previo deja a `public-ci` sin poder comprobar qué partes corrieron, rompe la regla de
la lista fija del control de la forma, y si ese trabajo falla se saltean las partes también en la cola). Ese primer
paso corre sólo en un pedido (`pull_request`, acción `synchronize`) de una rama de este repo; en un fork, en la cola,
en un push a `main`, o en `opened`/`reopened`/`ready_for_review` no pregunta nada y la parte corre entera. Usa el
guion de la BASE (`integrations/github/scripts/ci-fast-path.js` leído de la base, igual que `run-base-controls.sh`): un pedido no
puede cambiar la regla que lo deja correr menos. Si la base no trae el guion → corre entera. Si hereda, termina verde
en segundos y dice de qué corrida heredó. Costo: cada parte heredada igual pide una máquina (segundos de uso, pero
espera turno cuando hay muchos trabajos en cola).

**1b. El token.** Leer la corrida anterior pide el token con `actions: read`, y hoy el control de la forma deja leer
el token en un solo paso (`coverage-main`). Hace falta una excepción nueva, escrita literal en el control, para ese
paso, que lee la API ANTES del checkout (el diff, con la API `compare`) y no corre código del pedido.

**2. Cuándo hay camino corto (todo tiene que cumplirse; si algo falla o no se pudo leer → corrida entera y lo dice):**
- `before` (la punta anterior, del evento) es ancestro de `after`; en el tramo no hay merges; y cada cambio del
  tramo es un archivo NUEVO con el nombre exacto de una constancia (`CONSTANCIA` en `integrations/github/scripts/ci-fast-path.js`),
  modo 100644 (ni enlace ni ejecutable), JSON válido, sin `\r` y con tope de tamaño (cambio por Fable: hay pruebas y
  controles que recorren el repo real y sólo exceptúan ese nombre; un `sub/x.sh` o un fin de línea de Windows
  heredaría verde y lo frenaría la cola media hora después). Una constancia que se modifica o se borra → entera.
- Hay una corrida de `ci.yml`, evento `pull_request`, de ESTE pedido y con `head_sha` = `before`. El campo
  `pull_requests` de la API no sirve para saberlo (Fable: viene vacío en 176 de 200 corridas y no dice qué pedido la
  disparó). Por eso la corrida lleva un `run-name` con el número del pedido y el sha de su base, y se compara su
  `display_title`; si no coincide (otro pedido de la misma rama, o un pedido al que le cambiaron la base) → entera.
- Vale la última corrida terminada de ese commit (un borrador que pasa a listo deja dos), y no más vieja que un tope
  de horas (24 propuestas), que el resumen dice.
- En esa corrida, `controls-bench` y las cinco `suites-*` salieron `success`. `checks` puede haber salido rojo (ahí
  está la firma). Los resultados salen de la API de trabajos de la plataforma, nunca de un archivo que haya dejado la corrida
  anterior: ese archivo lo pudo tocar el código del pedido.

**3. Qué corre en el camino corto:** `checks` entera (5-7 min: ahí van el paso 9, el portón y la lista de nombres), y
`controls-bench-base` entera. Las cinco `suites-*` y `controls-bench` heredan.

> **Cómo quedó al programarlo (9/12).** `controls-bench-base` corre siempre: lee las constancias, así que su verde de
> la punta anterior no vale para la nueva. Windows en cada pedido (que entró a `main` el 9/12, después de este plan)
> también puede heredar, pero espera a `checks`: cuando la punta anterior salió roja por falta de firma, quedó
> salteado y en la nueva corre entero. En el caso de siempre, entonces, Windows no ahorra nada. Mover a Windows para
> que no espere a `checks` cambia el diseño de T-712 y queda afuera.

**4. El veredicto.** `public-ci` sigue siendo el único chequeo exigido, con el mismo nombre y la misma regla de hoy
(todas las partes en `success`): las reglas de la rama no cambian. Una parte heredada sale `success` y lo dice.

**4b. Segunda etapa, opcional (idea de Fable):** sacar el paso 9 de `checks` a una parte propia, `firma`. El rojo
diría sólo «falta la firma», y el camino corto correría esa parte sola en vez de los 5-7 min de `checks`. Cambia
también la corrida entera (una parte más), por eso va aparte.

**5. Si la punta anterior NO estaba verde salvo la firma** (una suite roja, el banco rojo, la corrida cancelada porque
se empujó encima, o no se encuentra): corrida entera, como hoy.

**6. La cola de merge y el portón no cambian.** La cola corre todo siempre: es la red de abajo si el camino corto se
equivocó. El portón corre dentro del paso 9, que siempre se vuelve a correr.

**7. Lo que se pierde.** En el commit de la constancia no se mide la cobertura del pedido (no corren las suites). Ojo:
la del commit anterior tampoco quedó publicada, porque esa ejecución salió roja; el pedido firmado queda sin cobertura
propia. La de `main` la sube la cola, que corre todo, así que `main` no pierde nada. Si en ese commit unas partes
heredan y otras no (raro: las heredables heredan todas o ninguna, salvo que a una le falte su trabajo en la ejecución
anterior), la cobertura del pedido sale a medias. Es informativa y no frena; arreglarlo toca el diseño de la cobertura
(T-588), y queda anotado acá. Si `main` avanzó entre los dos commits, las suites heredadas son de la mezcla con
el `main` anterior. Es el mismo atraso que la plataforma ya acepta hoy: un pedido verde no se vuelve a correr cuando `main`
se mueve, y la cola lo prueba contra el `main` de verdad.

## «Pendiente en vez de fallo»: recomiendo NO hacerlo ahora

Un trabajo de la CI de la plataforma no puede terminar «pendiente», y todas las salidas tienen un costo:
- un segundo chequeo exigido escrito por la API (`statuses: write`): desde la misma CI los forks no lo pueden
  escribir; se podría con un workflow aparte disparado al terminar la corrida (`workflow_run`), al costo de tener un
  workflow con permiso de escritura, que hoy el control de la CI no acepta;
- dejar `public-ci` en verde y la firma en otro chequeo: cualquiera con permiso de escritura en el repo podría
  ponerlo en verde a mano, salvo que la regla lo ate a la app de Actions;
- cancelar la corrida: se ve igual que una cortada por un empuje nuevo, y pide `actions: write`.
Con el camino corto se va la segunda corrida entera y su correo; queda un correo de «failed» por pedido firmado. Si
molesta, el dueño puede apagar los correos de la CI en su cuenta de la plataforma (es un ajuste suyo, no del repo).

## Qué archivos

- `integrations/github/scripts/ci-fast-path.js` (nuevo): la decisión, sin red salvo la API de la plataforma, con una salida JSON
  (`hereda`, `de_la_corrida`, `por_que`).
- El workflow de la CI pública (`ci.yml`): el `run-name` con pedido y base, el primer paso de las partes heredables y el permiso
  `actions: read`.
- `scripts/ci/check-public-workflow.js`: la forma nueva (`SHAPE`), la excepción literal del token para ese paso, y un
  caso rojo por cada regla nueva.
- `scripts/ci/controls-from-base.json`: el guion nuevo como archivo de regla (sale de la base).
- La guía de la CI (`guides/pieces/ci.md` y su `.en.md`): el camino corto en una sección.
- Pruebas: `scripts/tests/ci-fast-path.test.js` (nueva) y la de la forma de la CI.

Es un cambio de control: pide la firma del dueño (y ese pedido todavía corre la CI dos veces: la base no trae el guion).

## Cómo se prueba

- `ci-fast-path.test.js`, con un repo de prueba y respuestas REALES de la API guardadas como datos: sólo constancias
  nuevas → corto; una constancia cambiada o borrada, o constancia sobre constancia → entera; otro archivo → entera;
  nombres raros (`sub/x.sh`, enlace, ejecutable, `\r\n`, JSON roto, archivo enorme) → entera; empuje forzado →
  entera; un merge en el tramo → entera; corrida anterior cancelada, en curso, vieja o sin encontrar → entera; dos
  corridas del mismo commit → vale la última; una suite o el banco rojos antes → entera; dos pedidos de la misma rama,
  o un pedido con la base cambiada → entera; fork → entera; la API falla → entera; `opened` o `ready_for_review` →
  entera; un re-intento parcial de la corrida anterior.
- La cola y el push a `main` no cambian de tiempo ni de partes.
- La prueba de la forma de la CI (`public-ci.test.sh`, filtrada) con el archivo nuevo.
- En vivo, una vez: un pedido de prueba que cambia un control, sale rojo por la firma, se commitea la constancia y se
  mide que corrió sólo `checks` y cuánto tardó. Y el negativo: una suite roja más la constancia → corrida entera.
  Mirar también qué muestra la cobertura de ese pedido.
- Todas filtradas; nada de suite completa.
