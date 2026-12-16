# El modelo de la máquina de firmas (T-1278, épica 11)

Antes de la parte D, el dueño pidió un modelo formal de cómo viaja hoy una firma, para encontrar dónde se pierde un
click. Este documento lo resume. Los modelos están en esta carpeta, escritos en TLA+, y los revisó TLC, que recorre
todos los órdenes posibles de los pasos.

## Lo que salió, en corto

- **Ningún camino aplica algo sin click, y ninguno aplica dos veces la misma firma.** Eso se cumple hoy y en el
  diseño nuevo.
- **Hoy un click se puede perder de cuatro maneras**, todas sin aviso: se gasta dos veces sin efecto, lo pisa un agente
  de fondo, queda viejo porque cambió lo pedido, o la sesión se cerró antes de repetir el comando.
- **El camino nuevo de la parte A ya arregla tres de esas cuatro**: no hay comando que repetir ni pedido que venza.
  Pero trae tres maneras propias: el gancho muere a mitad de camino, el click se da en la pestaña de la coordinadora, o
  un «No» llega después del «Sí».
- **Con cuatro cambios en la parte D (D1 a D4, abajo), TLC no encuentra ningún contraejemplo**: ni click perdido en
  silencio, ni aviso falso, y todo «Sí» termina aplicado o avisado.

## Cómo viaja hoy una firma

1. El freno niega el comando y arma el cuadro con su sello (firma, sesión y huella del comando).
2. El dueño contesta «Sí, aprobar». El gancho del click lo anota como **libre**. No vence.
3. La sesión repite el comando. El freno primero **vence** el pedido anterior sin usar y le devuelve su click, **una
   sola vez**. Después gasta un click libre de la huella vigente y escribe el **pedido**.
4. El guion de la firma consume el pedido y escribe la constancia.

Si el comando sale 126 o 127, otro gancho devuelve el click. Un agente de fondo comparte la sesión con la pestaña, y
no vence un pedido de menos de un minuto.

Modelo: `SignatureToday.tla`. Las acciones son las de arriba más cambiar lo pedido, cerrar la sesión y que el dueño se
vaya o vuelva.

### Los contraejemplos de hoy

| # | Lo que pasa | Pasos que encontró TLC | Propiedad |
|---|---|---|---|
| H1 | El click vuelve una sola vez. Si el pedido queda sin usar **dos veces**, el click se gasta sin efecto. Pasa cuando otro freno niega el comando dos veces, o cuando el guion no llega a consumir el pedido. | cuadro → click → repetir → repetir → otro comando | `NoSpentClickLost` |
| H2 | Un agente de fondo repite el mismo comando firmado en menos de un minuto, con un segundo click. Al escribir su pedido, el viejo queda vencido **sin devolver su click**. | cuadro → click → click → repetir (pestaña) → repetir (fondo) | `NoSpentClickLost` |
| H3 | Lo pedido cambia entre el cuadro y el click (la lista, el plan, el comando). El click queda libre para una pregunta que ya no existe. | cuadro → click → cambia lo pedido | `NoStaleClick` |
| H4 | La sesión se cierra antes de repetir el comando. El click queda sin nadie que lo use. Por eso la lista de firmas no basta: el click vale sólo si la sesión que pidió repite. | cuadro → click → se cierra la sesión | `NoOrphanClick` |

Se cumplen: `NoApplyWithoutClick` (nada entra sin click) y `NoDoubleApply` (una firma no se aplica dos veces), con
2 clicks y 2 cambios de lo pedido: 2.388 estados distintos, todos revisados.

**Dueño ausente.** Sin dueño no hay click: nada entra, y nada vence por tiempo. El modelo no encontró otra falla por
eso. Lo que falla es lo de H3 y H4: mientras el dueño no está, lo pedido cambia o la sesión se cierra.

**Una carrera que el modelo no confirma.** El gancho de «no corrió» deja su marca antes de cerrar el pedido, y
`vencerPedidos` lo hace al revés. Mezclados, ninguno devuelve el click. Pero para eso la pestaña tendría que mandar
otro comando en el medio, y es secuencial. Un agente de fondo sólo vence un pedido de más de un minuto, y un 126 o un
127 sale al instante. Queda anotado como teórico, sin ficha.

## El camino nuevo (parte A)

`owner-decisions.js`: la sesión **pide** la decisión y el cuadro lleva su código. Al click, el gancho la marca
**tomada** y corre el guion. El guion termina **aplicada** o **fallida**. Con «No», **negada**. Nadie repite el
comando. Cada marca se crea una sola vez.

Modelo: `DecisionPath.tla`. La constante `PartD` prende los arreglos que siguen.

### Los contraejemplos del camino nuevo, tal como está

| # | Lo que pasa | Pasos que encontró TLC | Propiedad |
|---|---|---|---|
| N1 | El gancho muere entre «tomada» y el final: se cierra la herramienta, la máquina se duerme, se pasa de su tope. La decisión queda tomada para siempre, sin aviso. Pedirla de nuevo contesta «ya está tomada». | pedir → click → muere el gancho | `NoSilentLostClick` y `ClickEndsResolved` |
| N2 | La sesión corre de fondo y su cuadro lo contesta el dueño en la pestaña de la coordinadora. El gancho lo rechaza porque lo mostró otra sesión. El aviso le llega a la coordinadora, no a la que pidió, y la decisión queda pendiente. | pedir (de fondo) → click en la coordinadora | `NoSilentLostClick` |
| N3 | El mismo cuadro se muestra dos veces y el dueño contesta «No» después del «Sí». El código crea la marca de negada igual. Si el guion corría, lo frena y termina fallida. Si ya se había aplicado, avisa «no se aplicó nada», y es falso. | pedir → click Sí → click No | `NoFalseNotice` |
| N4 | (menor, con aviso) Una decisión fallida no se puede volver a pedir con el mismo comando: hay que cambiar algo para que cambie el código. | — | — |

Se cumplen: nada entra sin click y nada se aplica dos veces.

## Lo que cambia la parte D

La parte D pasa 10 decisiones a este camino. Así, cada una deja de depender de que la sesión repita el comando. Eso
borra H1, H2 y H4, porque no hay pedido que vencer ni click que devolver. H3 queda como regla del diseño: la huella
cambia con lo pedido, y una pregunta vieja no aplica lo nuevo. Hoy pasa en silencio; con D4 queda avisado.

Para que las propiedades se cumplan, la parte D tiene que sumar:

- **D1. La toma sin gancho vence y avisa.** Una decisión tomada cuyo gancho ya no vive vuelve a pendiente, y la
  sesión que la pidió recibe el aviso. Lo que vence es la toma, no el click. Hay que mirar si el proceso del gancho
  está vivo, no sólo el reloj. Con sólo el reloj, un gancho lento y uno nuevo pueden aplicar los dos: el modelo
  supone que se ve si murió.
- **D2. El click de la coordinadora vale para una sesión de fondo.** Vale con la coordinadora confirmada y con el
  sello que nombra a la sesión que pidió. El guion corre con la sesión de la decisión, como hoy.
- **D3. «No» sólo cierra una decisión pendiente.** Sobre una tomada o aplicada no crea la marca y no avisa nada falso.
- **D4. Una fallida se puede volver a preguntar** con el mismo comando. Vuelve a pendiente y pide un click nuevo.

Con `PartD = TRUE`, TLC revisó 1.528 estados distintos sin contraejemplo para las cinco propiedades. Una de ellas es
que todo «Sí» termina aplicado o avisado, con el gancho muriendo a lo sumo una vez.

## Lo que este modelo no cubre

- **Que el click sea de la persona.** El modelo lo da por cierto: el gancho es el único que lo anota y el agente no
  llena el cuadro. Eso lo cuida `owner-approvals.js`, no el orden de los pasos.
- **Los vecinos de la ficha:** el carril por sesión, el turno pesado con su reserva y que un carril no cierre otro en
  silencio. Acá entran sólo como «algo cambió y el guion falla». Si el dueño los quiere, van en un modelo aparte.
- **La delegación y la suspensión.** La coordinadora firmando por delegación queda afuera: no es un click.

Cada contraejemplo tiene su ficha de deuda: H1 a H4 son T-1315 a T-1318, y N1 a N3 son T-1319 a T-1321. N4 va en
la de N1. Cada una pide reproducir el caso en el código antes de arreglarlo.

## Cómo correrlo

TLC 1.8.0, de la página de versiones del proyecto TLA+ (tlaplus). Archivo `tla2tools.jar`, sha256
`23fd7a13617b05a86f2ed3de0d86776968fa1f4096bbff2f5db98190728d091d`, en `~/.tycon/tools/`. Pide Java 11 o más.

```bash
cd docs/signature-model
for c in *.cfg; do
  m=${c%%-*}
  java -cp ~/.tycon/tools/tla2tools.jar tlc2.TLC -noGenerateSpecTE -metadir "$(mktemp -d)" -config "$c" "$m.tla" > "${TMPDIR:-/tmp}/${c%.cfg}.out" 2>&1
  echo "$c: $?"
done
```

Sale 0 sin contraejemplo, 12 con una propiedad rota y 13 con una de liveness rota. Cada `.cfg` revisa una sola
propiedad. Los que terminan en `partD-FALSE`, `-noconsume`, `-twice` o no dicen parte son los del contraejemplo: tienen que
salir 12 o 13, salvo `NoApplyWithoutClick` y `NoDoubleApply`, que salen 0.
