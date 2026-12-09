# T-737 — plan (BORRADOR, a medias, sin revisión de Fable)

Que el commit que sólo suma la constancia no vuelva a correr toda la CI de un pedido.

## Lo que se leyó (hechos)

- El chequeo que exigen las reglas de `main` es uno solo: `public-ci` (de la app de GitHub Actions). La rama tiene
  cola de merge; la cola corre TODO otra vez (también Windows y el piso del instalador) sobre el pedido mezclado.
- La firma se exige en el paso 9 (`repo-lint`) de `scripts/ci/public-ci.sh`, que corre `run-base-controls.sh run`
  de la BASE. Ese paso vive dentro de la parte `checks` de la matriz. El paso 7b (`controls-bench-base`) también
  puede pedir la firma (un freno que se afloja).
- Las partes de un pedido: `checks`, `controls-bench`, `controls-bench-base`, `suites-1..5-of-5`. Una corrida de
  pedido tarda hoy 10-30 min de reloj.
- `.github/control-changes/` lo leen, además de `run-base-controls.sh`: el pre-commit, `bench-against-base.js`,
  `spanish-names.js`, `tycon-ci-gate.js` (constancias con su cuadro), y varias suites (`signed-record-approval*`,
  `approvals-removed`, `public-ci.test.sh`, …). Falta ver cuáles de esas suites miran las constancias del repo
  real y cuáles arman las suyas.
- `ci.yml` está atado a `scripts/ci/check-public-workflow.js` (forma exacta, línea por línea): cambiar uno es cambiar
  los dos en el mismo commit, y es un cambio de control (pide la firma del dueño).

## Idea en curso (sin cerrar)

1. **Camino corto, sólo en `pull_request` / `synchronize` de una rama del repo (nunca de un fork, nunca en la cola).**
   Un trabajo nuevo y chico, `decide`, que corre el guion de la BASE (`git show <base>:scripts/ci/ci-fast-path.js`,
   como `run-base-controls.sh`; si la base no lo trae → corrida entera) y decide `fast` o `full`:
   - `before..after` del evento: `before` es ancestro de `after`, sin merges en el tramo, y cada cambio es un
     archivo NUEVO (`A`) en `.github/control-changes/`. Una constancia que se modifica o se borra → entera.
   - La corrida anterior de `ci.yml` para `before` y para ESTE pedido terminó (no cancelada), y cada parte salió
     verde salvo las que leen constancias. Los resultados salen de la API de trabajos (no de un archivo que haya
     escrito la corrida anterior: ese archivo lo pudo tocar el código del pedido). Pide `actions: read`.
   - Si algo de eso no se cumple o no se pudo leer → `full`, y lo dice. Nunca `fast` por defecto.
2. En `fast`, la matriz corre sólo una parte nueva, `firma` (el paso 9, y el 7b si la corrida anterior lo corrió),
   y las demás no piden máquina. `public-ci` acepta «salteado» para esas partes sólo con `decide = fast`.
   Pendiente: si mover el paso 9 a su propia parte también en la corrida entera (así se sabe, por la API, que lo
   único rojo era la firma).
3. Si la punta anterior NO estaba verde salvo la firma: corrida entera, como hoy.
4. **La cola no cambia**: corre todo. Es la red de abajo si el camino corto se equivocó.

## «Pendiente en vez de fallo» (sin solución limpia todavía)

Un trabajo de GitHub Actions no puede terminar «pendiente». Las salidas vistas:
- un estado aparte (`statuses: write`) como segundo chequeo exigido → rompe los pedidos de forks (su token no
  escribe) y suma un permiso de escritura que el control de la CI hoy no acepta;
- cancelar la corrida → se ve como «cancelado», ambiguo, y pide `actions: write`;
- dejarlo rojo y que el dueño apague los correos de Actions en su cuenta (un ajuste de GitHub, no del repo).
Recomendación provisoria: hacer sólo el camino corto (se va la segunda corrida entera y su correo); lo del
«pendiente» como decisión aparte.

## Falta

- Confirmar qué suites leen las constancias reales (si alguna las lee, va en la parte `firma`).
- Cuánto tarda hoy el paso 9 solo (el ahorro real de reloj).
- Cómo se prueba: casos del guion `decide` (sólo constancias / otra cosa / punta anterior roja / cancelada / fork /
  base sin el guion) en una suite propia, y la forma nueva en `check-public-workflow.js`.
- Revisión de Fable.
