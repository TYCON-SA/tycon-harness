# Las fallas que main ya tiene en Windows

Cada falla anotada acá tiene su tarea. La lee `scripts/ci/windows-pr.js`. Una falla anotada avisa y no frena el pedido;
una que no está, frena (el dueño eligió «bloquear» el 8/12, T-712).

**Un archivo por falla**, así dos pedidos que arreglan Windows a la vez no tocan el mismo archivo (T-1146). El nombre
sale del escenario y el paso: `<escenario>--<paso>.json`, y el paso de una suite va sin `suite:`. Por ejemplo, la suite
`bash-write-after.test.js` en el escenario `suites` va en `suites--bash-write-after.test.js.json`. Un archivo con otro
nombre rompe la lista, y con la lista rota no se ensaya.

Cada archivo es un objeto con:

- `scenario` y `step`: el escenario y el paso que fallan.
- `task`: la tarea que la arregla (`T-<número>`).
- `why`: qué falla.
- `match`: su firma, una expresión que tiene que aparecer en el detalle del hallazgo. Otra falla en el mismo paso frena.

Una falla que a veces pasa y a veces no lleva además `"intermittent": true` y su fecha de revisión (`"until":
"AAAA-MM-DD"`, a 90 días como mucho). Tapa su falla y nunca frena por pasar. Una semana antes avisa, y vencida deja de
tapar la falla (frena como nueva) hasta que se firme una fecha nueva o se saque.

La instalación de cero no se anota. Cuando la tarea entra, su archivo se borra en ese mismo pedido: con «bloquear», una
anotada que ya no falla pone rojo el ensayo. Cambiar esta carpeta pide la constancia del dueño, como todo `scripts/ci/`.
