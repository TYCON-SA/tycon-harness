# El modo autónomo de la coordinadora

En inglés: [autonomous-mode.en.md](autonomous-mode.en.md).

Esta página es para quien trabaja con una coordinadora y quiere dejarla trabajando sola: de noche, un fin de semana o
mientras está en otra cosa. Qué es la coordinadora y cómo se arranca está en
[Trabajar con una coordinadora](working-with-a-coordinator.md); sus reglas completas, en
[Coordinar varias sesiones en una máquina](coordination.md).

## Qué es

El modo autónomo es la coordinadora trabajando **con el dueño ausente**. El dueño se va, y la máquina sigue: las
sesiones terminan lo que tienen, lo que no necesita al dueño entra a `main`, y lo que sí lo necesita lo espera
juntado.

No es otra herramienta ni otra configuración. Es la misma coordinadora, con una marca que dice «el dueño no está».

## Para qué sirve

- **La noche rinde.** Lo ya aprobado avanza solo: pruebas, revisiones, pedidos de cambio que entran a `main` con la CI
  en verde.
- **El dueño no vuelve a un desorden.** Lo que necesita su firma lo espera en una lista, de a uno, con su contexto.
- **Nadie queda parado esperando una respuesta.** Una sesión que necesita al dueño deja la pregunta escrita y sigue con
  otra cosa.

## Cómo se invoca

El dueño se lo dice a la coordinadora con sus palabras, en su pestaña: «seguí en autónomo», «me voy», «hasta mañana».

- **Qué pasa por dentro.** La coordinadora pone la **marca de ausente**:
  `marker.js owner-away set --phrase "<lo que dijo el dueño>"`. La frase tiene que estar en un mensaje que el dueño
  tipeó en su pestaña en los últimos 30 minutos: el agente no se pone la marca solo, ni por un mensaje de otra sesión.
- **Cómo se ve.** La oficina (`/office`) la muestra mientras está puesta.
- **Cómo se levanta.** Sola, cuando el dueño vuelve: un mensaje suyo, un mensaje suyo desde la oficina, una firma suya, o
  a las 24 horas.

Sin la marca, el dueño cuenta como ausente cuando lleva un rato sin escribir ni firmar en esta máquina (los minutos de
`plan_review.owner_away_minutes`, 20 de fábrica); la marca sólo adelanta lo que pasaría solo. La pregunta tiene una sola
respuesta: `node <arnés>/scripts/lib/owner-away.js status` dice «ausente» o «presente», con el motivo. Antes de no
mostrar un cuadro, la sesión lo corre; si dice «presente», el cuadro sale. `owner-next` usa la misma respuesta.

Callado en esta máquina, el dueño no está ausente si escribió o contestó un cuadro en otra máquina suya dentro de esos
minutos. Cada máquina con la clave aprobada en el sitio de la organización le manda su hora, y el sitio le devuelve sólo
las de las otras máquinas de la misma persona. Viajan un cuadro contestado, una firma en persona y un mensaje que la
conversación anota como tipeado por la persona. Un mensaje reenviado por otra sesión o uno programado no cuentan: son un
dato, no la persona. Con la marca de ausente puesta, la máquina avisa «me fui» y su hora deja de contar en las otras.
Esa hora sólo apaga el «ausente»: no firma nada en otra máquina. Sin sitio o sin red, cada máquina mide sólo lo suyo.

**La ausencia no se declara en un encargo.** Un texto que dice «el dueño está ausente» o «sin cuadros» no vence ni se
levanta cuando el dueño vuelve, y una sesión lo seguiría obedeciendo con el dueño ya de vuelta. Tampoco se reenvía
entre máquinas: una frase reenviada desde otra no prueba nada. `coordination.js open` avisa si el
encargo de una sesión la declara.

## Sus reglas, y qué gana cada una

| Regla | Qué gana |
|---|---|
| **La marca.** El dueño dice que se va y la coordinadora la pone; se levanta sola cuando vuelve. | Todas las sesiones saben, sin preguntar, que no hay a quién preguntarle. |
| **Sin cuadro de opciones.** Con el dueño ausente (la marca o el silencio, según `owner-away.js status`), nadie abre un cuadro de preguntas: la decisión queda escrita, con su recomendación, y la sesión sigue con lo demás. | Un cuadro abierto de madrugada dejaba una sesión parada horas, esperando a alguien que no estaba. |
| **Las firmas se juntan para la vuelta.** Lo que pide la firma del dueño queda en su lista; cuando vuelve, la coordinadora se lo pasa de a uno, por click. Las firmas que tocan los mismos archivos van en un solo pedido. | El dueño firma todo junto, en un rato, y una firma no vence a otra. |
| **La coordinadora da lo que puede.** Lo de rutina que la organización le delegó (por ejemplo, aprobar un plan común cuando la revisión automática dio «aprobado») lo firma ella. | Lo que se deshace no espera al dueño. |
| **El arreglo que abre por delegación dice quién lo abrió.** Con la marca puesta y los modos de trabajo prendidos (en los repos del arnés ya lo están; en los productos, desde el 5 de enero de 2027), queda en un modo sin historia, y el pedido dice «lo abrió la coordinadora por tu delegación». Lo que se puede abrir es lo mismo de siempre. | A la mañana se ve qué arreglos salieron sin que nadie eligiera el modo. |
| **Avisos según el perfil.** Con el dueño ausente, la organización elige qué le llega por los canales de aviso (Telegram, Slack, Teams o correo): ver abajo. | Cada organización decide si quiere enterarse de noche o recién a la mañana. |

### Los avisos con el dueño ausente

La opción `coordination.away_notify` del perfil del equipo dice qué le llega al dueño mientras está ausente:

| Valor | Qué le llega |
|---|---|
| `signatures` (de fábrica) | Un aviso por cada firma o permiso que queda esperándolo. Lo espera igual en su lista: el aviso sólo le cuenta que está ahí. Es una línea: en qué coordinadora espera el cuadro y qué se decide. No trae un comando ni la pregunta del cuadro: la firma se da en esa máquina o por control remoto. |
| `broken-only` | Sólo lo que se rompió de verdad: un control que no corre, una caída. Las firmas esperan en silencio. |
| `never` | Nada. Todo lo espera en su lista para cuando vuelva. |

Se cambia desde el perfil del equipo, como cualquier otra opción de la coordinadora.

## Qué hace la coordinadora durante la noche

Las reglas dicen qué no se hace con el dueño ausente. Esto es lo que la coordinadora sí hace para que la noche rinda:

- **No se queda esperando.** Mira sus sesiones cada 20 a 30 minutos con un despertador propio (en Claude Code, `/loop`
  sin intervalo). Esperar a que una sesión le escriba deja horas muertas: una sesión trabada no siempre avisa.
- **Le da otra fila a la sesión que termina.** Una sesión libre es tiempo perdido. Lo que pide firma queda listo y en la
  lista del dueño, y la sesión sigue con otra cosa.
- **Si se acaban las filas asignadas, toma otras.** Elige las que no tienen dueño, no piden firma y no están bloqueadas.
  Primero las que rompen algo, después las de frenos y seguridad.
- **Deja el resumen antes de la mañana.** Qué entró a `main`, qué espera la firma del dueño (de a uno, con su archivo) y
  qué quedó trabado y por qué. El dueño lo lee en un minuto y sabe por dónde empezar.

## Qué NO hace

El modo autónomo no le da a la coordinadora nada que no tuviera. Con el dueño ausente:

- **No firma lo del dueño.** Un plan delicado, un cambio a un control, lo que pide una contraseña y lo irreversible
  esperan su vuelta, siempre.
- **No se saltea los frenos.** La paran igual que a cualquier sesión.
- **No decide el producto.** Qué se construye y en qué orden lo decide el dueño; de noche se avanza con lo ya decidido.

## El botón de pánico

Cada ejecución de una historia también trabaja en modo autónomo: el control de cierre no la deja terminar el turno con
un control en rojo. Si hace falta parar ese modo en todas las ejecuciones de la máquina a la vez, lo hace una persona,
en su terminal, escribiendo el motivo en el archivo `STOP_AUTONOMY` de la carpeta del estado:

```bash
echo "<por qué las paro>" > ~/.tycon/state/STOP_AUTONOMY
```

- **Vale sólo con el motivo adentro.** Un archivo vacío, una carpeta o un enlace con ese nombre no paran nada: los crea
  cualquier comando sin querer y no dicen quién ni por qué. Cada uno que no vale queda anotado en `gates.log`
  (`autonomy-panic`, `ignored`), y cada detención también (`stopped`, con el motivo).
- **Una sesión no lo puede poner.** El freno de escrituras frena toda forma de crear o vaciar un archivo en la carpeta
  del estado, `touch` incluido.
- **Se levanta a mano.** La persona borra el archivo; `resume-autonomy` no lo saca. La otra forma, la variable
  `STOP_AUTONOMY=1`, vale sólo en el entorno con que arranca la herramienta.

## Un ejemplo de una noche

Inventado, para mostrar la forma.

A las 23, el dueño le dice a la coordinadora «me voy, seguí en autónomo» y cierra la computadora. La coordinadora pone la
marca.

Durante la noche:

- Tres sesiones terminan arreglos chicos que ya estaban aprobados. Sus pedidos pasan la CI y entran a `main`.
- Una sesión necesita decidir entre dos formas de un arreglo. No abre un cuadro: deja escrito cuál recomienda y por qué,
  y la coordinadora le da otro trabajo de la fila.
- Otra sesión termina un cambio a un control. Pide su firma, que queda en la lista del dueño; como el perfil dice
  `signatures`, al dueño le llega un aviso de una línea. La sesión sigue con lo demás.
- La coordinadora aprueba dos planes de rutina, porque la organización se los delegó.

A las 8, el dueño escribe «buen día». La marca se levanta sola. La coordinadora le pasa lo que lo esperaba: la firma del
control, por click, y la decisión que quedó escrita, con su recomendación. Todo lo demás ya está en `main`.
