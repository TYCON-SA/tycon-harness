# Step 8 — HITL #2: confirmar push

**Objetivo**: pausa antes del `git push`. Mostrar resumen final, dar última oportunidad de cancelar.

## Acciones

### 8.0 — Modo `pr`: el control del pedido, antes de abrirlo

En modo `push` este punto no corre: sigue el 8.1.

El pedido corre el portón del arnés (`tycon-ci-gate.js`) contra la rama destino. Lo que más sorprende ahí es una
evidencia vieja: al traer la destino a la rama cambió código que una historia ya había probado en vivo. Antes del commit
eso no se mide, porque se compara sobre commits. Acá los commits ya están: se corre **ese mismo control**, sobre una
copia descartable de lo que va a tener el pedido. Tarda segundos. Es un adelanto: el que decide sigue siendo el pedido.

Los campos, escritos enteros: `<step>` es el del Step 0.7, y `<copia>` es la ruta de una carpeta temporal que todavía no
existe. La copia lleva la misma fusión que arma el servidor: la destino con `<source>` encima. Con `9c`, antes
`<source>` trae la destino, como hace el 9b.2. Son commits sueltos: ninguna rama se mueve.

```bash
HARNESS="${TYCON_GUIDES_DIR:-$HOME/.claude/tycon-harness}"
NM="⚠️ control del pedido NO MEDIDO:"
if [ ! -f "$HARNESS/scripts/ci/tycon-ci-gate.js" ]; then echo "$NM no está el portón en $HARNESS"
elif ! git -C '<repo>' fetch --quiet origin '<target>'; then echo "$NM no pude traer origin/<target>"
elif ! git -C '<repo>' grep -qF tycon-ci-gate.js '<source>' -- ':(glob)*.yml' ':(glob)*.yaml' ':(glob).*/workflows/*' pipelines; then echo "$NM ningún pipeline de <source> nombra el portón"
elif ! TREE="$(git -C '<repo>' merge-tree --write-tree 'origin/<target>' '<source>')"; then echo "$NM no pude mezclar <source> con origin/<target> (¿hay conflictos?)"
else
  TIP='<source>'
  if [ '<step>' = 9c ]; then TIP="$(git -C '<repo>' commit-tree "$TREE" -p '<source>' -p 'origin/<target>' -m 'copia: la destino traída')"; fi
  MERGE="$(git -C '<repo>' commit-tree "$TREE" -p 'origin/<target>' -p "$TIP" -m 'copia: la fusión del pedido')"
  if git -C '<repo>' worktree add --quiet --detach '<copia>' "$MERGE"; then
    node "$HARNESS/scripts/lib/node-floor.js" --gate "$HARNESS/scripts/ci/tycon-ci-gate.js" --repo '<copia>' --base 'origin/<target>'; echo "control del pedido: salió $?"
    git -C '<repo>' worktree remove --force '<copia>'
  else echo "$NM no pude armar la copia"; fi
fi
```

El cierre del portón («Que hayan llegado acá significa…») habla del servidor: acá no aplica.

- **Salió 0 con el ✅ del portón** → sigue el 8.1, con una línea en el resumen: «Control del pedido: ✅». Si la salida trae
  avisos, o dice «no medido» o «no verificable desde este repo» en la evidencia de una historia, esa parte va como **sin
  medir**, no como ✅.
- **Salió 1 con la lista `❌ tycon-ci-gate`** → 🔴 **el pedido no se abre**: no se ofrece la opción (a) ni se pasa al 9b.
  El pedido saldría rojo por lo mismo. Decir cada problema de la lista. Con `evidencia-vieja`, tres cosas:
  1. qué historia (el archivo que nombra el renglón);
  2. qué archivo cambió y en qué commit (están en el mismo renglón; un commit que no está en `<source>` es la mezcla de la
     copia: el cambio viene de la destino);
  3. qué prueba hay que repetir: la que guardó la evidencia de esa historia. Con el archivo de la historia, la lista:

  ```bash
  KEY="$(node "${TYCON_GUIDES_DIR:-$HOME/.claude/tycon-harness}/skills/tycon-pipeline/scripts/pipeline.js" evidence-key --story '<repo>/<archivo de la historia>')" \
    && git -C '<repo>' ls-tree -r --name-only '<source>' -- .advisors/dod-runtime/ | grep -F "/$KEY-"
  ```

  La prueba se repite sobre `<source>` como la va a llevar el pedido, su evidencia se commitea en `<source>`, y se vuelve
  a correr el skill desde el Step 0. 🔴 Con `9c`, antes se trae la destino a `<source>` con el `update-branch` del 9b.2:
  si se la trae después, la mezcla queda más nueva que la evidencia y vuelve el rojo. Una evidencia con la fecha
  cambiada, sin repetir la prueba, no vale.
- **`NO MEDIDO`, o salió sin ese ✅ ni esa lista** (no pudo revisar) → **no es verde**. El resumen del 8.1 lleva «Control del
  pedido: ⚠️ sin medir — <motivo>», y el dev decide sabiéndolo.

### 8.1 — Presentar resumen

```
✅ Merge listo para pushear

Hash: <merge_commit_hash>
Target: <target>
Source: <source>

Build: ✅ OK
Tests: ✅ <N>/<N> PASS, 0 regresiones

Archivos cambiados: <N>
Commits incluidos en el merge: <N>

Mensaje del merge commit (primera línea):
<subject_line>

Opciones:
(a) Pushear a origin/<target> (recomendado)
(b) Cancelar el push — deja el merge commit local, vos pusheás cuando quieras
(c) Ver el mensaje completo del merge commit antes de decidir
```

### 8.1b — Modo `pr` con el repo en GitHub: decir qué versión sube

En modo `pr` no hay merge local, así que el resumen de arriba habla de la rama y del pedido que se va a crear. Si el
remoto es de GitHub, además se muestra **el número de versión que el pedido va a llevar**, antes de pedir el sí:

```bash
node "${TYCON_GUIDES_DIR:-$HOME/.claude/tycon-harness}/scripts/tools/merge-pr.js" plan --repo <repo> --source <source> --target <target> --keep-mode <mode del Step 0.7>
```

🔴 **Siempre con `--keep-mode`**: el modo y el paso quedaron fijos en el Step 0.7 y este
plan no los cambia; sólo recalcula `suites`, que puede bajar de `server` a `machine` (por ejemplo,
la política de la rama se apagó, o `az` dejó de contestar). Si bajó: **volver al 7.2** y correr las
suites completas en esta máquina (en modo `pr`, sobre el merge de prueba del 7.0) antes de pedir el
sí; la línea `Tests:` lleva el `suitesReason` nuevo. El resumen de 8.1 repite `suitesReason`.

Del JSON: con `step: "9c"` y `version.action: "bump"`, agregar al resumen una línea «la versión sube de
`<version.from>` a `<version.to>`» y decir que el paso siguiente deja ese cambio en un commit de la rama (sólo
`version.json`). Es el plan: el número final se calcula al empujar, con la rama ya al día, y puede ser mayor si entró
otro pedido en el medio. Con `version.action: "none"`, o con `version` en `null`, no hay nada que mostrar. Si el plan
trae `notes` (por ejemplo, falta declarar `merge.check`), van en el resumen: el dev tiene que saber, antes de aprobar,
que el pedido no se va a abrir. El plan dice también de dónde leyó el modo y el control
(`configFrom`): del repo o, en un clon del repo público del arnés, del clon de mantenimiento que declara la máquina. Si
el plan sale 2 no hay modo que suponer: mostrar su motivo y parar.

### 8.2 — Manejar respuesta

**Si elige (a)**: pasar al Step 9 (en modo `pr`: al 9b, con un remoto de Azure DevOps o de GitHub).

**Si elige (b) — cancelar push**:
- Output al usuario:
  ```
  ⚠️ Push cancelado. El merge commit `<merge_commit_hash>` quedó LOCAL en `<target>`.
  
  Para pushear después: `git push origin <target>`
  Para abortar: `git reset --hard HEAD~1` + `git push origin <target> --force-with-lease` (si ya estaba pusheado el reset).
  
  Volviendo a `<source>`...
  ```
- Hacer Step 10 parcial (checkout source) y terminar.

**Si elige (c) — ver mensaje completo**:
- Mostrar `git log -1 --format=%B HEAD` (merge commit body)
- Volver a 8.1 (re-mostrar opciones)

## Edge cases

- **Si Step 7 amendó el merge commit**: el hash cambió. Asegurarse de mostrar el `merge_commit_hash_post_amend`, no el original.

## Output del step

```json
{
  "user_approved_push": true|false
}
```

Pasar al Step 9 solo si `user_approved_push: true`.
