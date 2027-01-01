# ===================================================
# REGLAS DE GITHUB — lo que `gh` no dice solo
# ===================================================

**Principio, el mismo que en cualquier plataforma: lo que un comando no muestra no prueba que no exista, y un mensaje
que no es un error tampoco es una confirmación.** Antes de una acción con efectos (encolar, mergear, reintentar,
avisarle a alguien que algo ya está), se busca evidencia positiva del estado real.

## 1. La cola de merge esconde el auto-merge

Con una cola de merge en la rama, `gh pr merge --auto` contesta
«The merge strategy for main is set by the merge queue» y aun así deja el pedido encolado. Ese texto no dice si quedó
o no: se confirma leyendo el pedido,
`gh pr view <n> --json autoMergeRequest` (y, si la rama tiene cola, si está en ella: `isInMergeQueue` por GraphQL). Un
pedido que sale de la cola sin mergear no avisa: se mira de nuevo cuando termina su CI.

## 2. `gh pr checks` antes de concluir

Que el pedido diga que se puede mergear, o que la lista de pedidos no lo muestre trabado, no dice si la CI pasó. Antes
de afirmar que algo pasó o falló: `gh pr checks <n>`. Un control en curso no es verde, y uno que no aparece es «no
sé», nunca «pasó». Mirá el código de salida antes de cualquier tubo.

## 3. Encolar sólo con verde y CodeQL en 0

Un pedido entra a la cola (por `gh pr merge --auto` o por la mutación `enqueuePullRequest`) sólo con todos sus controles
en verde y sin alertas abiertas de CodeQL en su merge
(`gh api repos/<dueño>/<repo>/code-scanning/alerts?ref=refs/pull/<n>/merge&state=open`). La constancia de un cambio de
control se pide y se commitea antes: GitHub rechaza empujes a una rama que está en la cola, y un pedido encolado sin
ella hay que sacarlo de la cola, empujar y volver a encolarlo. Un pedido cuyo título empieza con «No encolar» está
retenido a propósito: no se encola, aunque esté en verde, hasta que quien lo retuvo le cambie el título.

Los hallazgos de calidad de CodeQL no son alertas: no entran en ese cero y el control del análisis sale en verde con
ellos. Los que caen en renglones que el pedido toca salen como anotación «CodeQL calidad (<regla>)» en el trabajo
«Analyze (…)» de su punta, y también cuentan: el paso «Calidad del pedido» del chequeo exigido (`public-ci`) sale en rojo
con una, y también si el análisis no midió o no terminó, y con él el chequeo entero. El aviso de pedidos y el turno de la coordinadora lo dan
por no listo. GitHub da la lista entera sólo de main
(`gh api repos/<dueño>/<repo>/code-quality/findings?state=open`, que ignora `?ref=`), y ahí aparecen también los que
el pedido no ve, como uno que se movió de renglón. Después de que un pedido entra, esa lista tiene que seguir en cero. El
aviso de arranque y el turno de la coordinadora dicen el más nuevo («hallazgo de calidad abierto»); se arregla con un
pedido antes de encolar el siguiente. Una anotación no se puede descartar como una alerta: un hallazgo que no es tal se
resuelve cambiando el renglón, o lo decide el dueño.

## 4. La identidad noreply en las copias de prueba

Una copia de laboratorio que hace commits usa una identidad de prueba (`lab@example.invalid`) o la noreply de GitHub
(`<usuario>@users.noreply.github.com`), nunca el correo de la persona: un commit con el correo real que llega a un repo
público lo publica, y no se borra.

## 5. Sacar un pedido de la cola

`gh pr merge <n> --disable-auto` no saca de la cola un pedido que ya está encolado (dice que ya está en la cola y sale
con 0); a uno que todavía no entró le apaga la entrada automática, y por eso el freno de cómo entra un pedido la frena.
Un pedido en choque se saca en dos pasos, un pedido por vez: se lee su id y se corre la mutación escrita tal cual, con
ese id escrito a la vista:

    gh pr view <n> --json id --jq .id
    gh api graphql -f query='mutation($id:ID!){ dequeuePullRequest(input:{id:$id}){ mergeQueueEntry{ state } } }' -f id=<id>

Con el id armado por la terminal (`-f id="$ID"`, o metido adentro de la consulta: `"…{id:\"$id\"}…"`), o en un bucle
de varios pedidos, el freno de los merges no lo puede leer y la frena a propósito. Después se confirma con
`isInMergeQueue` por GraphQL (regla 1).

## 6. Donde `gh pr` no anda: la API

`gh pr` y `gh issue` usan GraphQL. En la nube de Claude los dos contestan 403 («GitHub GraphQL is not available»), con
cualquier credencial: repetirlos no sirve. Ahí el pedido se abre y se lee por la API, que sí anda en el repo conectado:

    gh api repos/<dueño>/<repo>/pulls -f title='<título>' -f head='<rama>' -f base='<rama de destino>' -F body=@'<archivo del texto>' --jq '.number, .html_url'
    gh api repos/<dueño>/<repo>/pulls/<n> --jq '.state, .head.sha, .merged'

El dueño y el repo van escritos tal cual. El primero abre un pedido y pasa por la misma ventana de permiso que
`gh pr create`; en un repo donde los pedidos nacen en borrador, suma `-F draft=true`. Sus controles se leen con `gh api repos/<dueño>/<repo>/commits/<sha>/check-runs`. Lo que existe sólo en
GraphQL (la cola de merge, la entrada automática) desde ahí no se puede leer ni pedir: se dice, no se da por hecho.
