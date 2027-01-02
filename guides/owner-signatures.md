# Las firmas del dueño

Algunos pasos del arnés no los puede aprobar el agente que trabaja. Esta guía (en inglés, [owner-signatures.en.md](owner-signatures.en.md)) lista todas esas firmas, con el nombre que
lleva cada una en el perfil del equipo. Sirve para decidir dos cosas del perfil:

- `approvals.delegated_signing`: las firmas **de trámite**. Las da **el arnés solo**, en cualquier sesión y en cualquier
  máquina, con o sin coordinadora (ver «Las firmas de trámite las da el arnés»).
- `approvals.owner_only`: qué firmas son sólo del dueño. Una firma no puede estar en las dos listas: si lo está, la
  lista de trámite se lee rota y ninguna sale sola.

## Las firmas de trámite las da el arnés

Una firma que el perfil pone en `approvals.delegated_signing` no le llega a nadie: no abre ventana ni cuadro y no espera a
la coordinadora. El arnés la da solo, en la sesión que la pide (también para sí misma), en sesiones del arnés y de
productos, y en cualquier máquina, sin lista de máquinas.

- **Pasa por el mismo control de contenido que antes.** Cada guion comprueba lo suyo antes de firmar sin persona: el plan,
  con la revisión automática aprobada sobre ese mismo plan, y nunca el de una historia delicada (ese plan y su maqueta,
  sólo con el click o el «aprobado» del dueño, aunque el perfil nombre `plan-approval:delicada`); la comparación con main, que la historia no sea delicada; el
  guardado, con la historia limpia; el camino corto, dentro del cupo y sin rutas de riesgo alto. Si ese control dice que no, la firma va a una persona, como siempre, y la ventana dice por
  qué no salió sola.
- **La constancia la escribe el arnés, no el agente.** Queda en el registro común de firmas con vía `automatic`,
  firmante «arnés (firma de trámite)», quién la pidió, para qué sesión y qué se firmó. En la consola de la sesión queda un
  aviso de una línea. La carpeta del estado y el registro siguen protegidos: el agente no los escribe.
- **Lo que la CI revisa con tu cuadro no sale solo.** Con la regla del cuadro en freno, una firma cuya constancia la CI
  pide con tu cuadro (un cambio de control, una exención) no la da el arnés ni la
  coordinadora por delegación, aunque el perfil la liste: saldría sin cuadro y el pedido no entraría. Te llega su cuadro,
  y con tu click la constancia del pedido que había salido sin él se reescribe en el mismo archivo.
- **Las listas se cambian sólo en el perfil del equipo**, con un pedido a ese repo. Una organización que quiere devolverle
  una firma a la persona la saca de `approvals.delegated_signing` o la pone en `approvals.owner_only`.
- **A una persona le quedan**: el cambio de controles (`control-change`), lo irreversible y producción (todo el nivel 3,
  con la emergencia), apagar un freno o saltear las pruebas o la revisión a fondo (todo `approvals.owner_only`: `TYCON_NEW_NAMES`,
  `TYCON_TEST_GATE`, `DOD_BYPASS`, `adversarial-skip`, `no-deep-review` y los demás), y nombrar o retirar a la coordinadora.
  Ninguna de esas sale sola aunque un perfil la liste.
- **Eximir un hallazgo crítico (`critical-waiver`) tampoco sale sola**, aunque el perfil la liste: un crítico lo decide
  una persona, y la constancia del trámite no nombra a ninguna. Va por la delegación a la coordinadora, que nombra al
  dueño, o por el click del dueño. La terminal queda de emergencia.
- **Los escapes de trámite** (los `escape:…` de la lista, que pasan por el freno de seguridad) también salen solos, cada
  uno en su forma de siempre y sin otra firma en el mismo comando. Su constancia la escribe el freno de seguridad con vía
  `automatica`, y vale para lo que la pide después (cerrar como deuda, el rojo esperado de la matriz).

Lo que sigue sobre la delegación a la coordinadora vale para lo que el perfil no pone en la lista de trámite.

Las dos listas se escriben sólo en el perfil del equipo: ni el archivo de la máquina ni una variable las cambian. Las
tablas de esta guía salen de `scripts/lib/signatures.js` con `node scripts/tools/signatures-guide.js --write`, y una
prueba falla si no coinciden.

## Quién aprueba

Depende del repo, no de la máquina:

- En los repos del arnés, las firmas son del dueño, y la ventana dice «Firma del dueño».
- En cualquier otro repo, las aprueba el dev, y la ventana dice «Lo aprobás vos». Vale también en la máquina del dueño.

El repo se reconoce por su remoto (`scripts/lib/harness-repo.js`), no por el nombre de la carpeta. La firma se pide igual
en los dos casos: lo que cambia es quién la da.

## Qué te pide aprobar cada modo de trabajo

El [modo de trabajo](work-modes.md) dice qué pasos lleva un cambio, y con eso qué te llega para aprobar. Elegirlo también
es un click tuyo, pero no es una firma: por eso no está en las tablas de esta guía.

| Modo | El plan (`plan-approval`) | Lo que no se pudo probar en vivo (`runtime-waiver`) | Abrir el pull request (`save`) |
|---|---|---|---|
| Funcionalidad nueva | Te llega si es delicado, o si la revisión automática no dio «aprobado» | Te llega | Sí |
| Mejora | Te llega siempre | No: el modo no trae la prueba en vivo | Sí |
| Cambio chico | No hay plan | No | Sí |
| Urgencia | No hay plan | No | Sí |

La tabla supone que tu perfil no delega nada. Si delega `save`, por ejemplo, abrir el pull request no te llega.

- **Un ejemplo.** Sumás un filtro a una lista con «Mejora»: aprobás el plan y, al final, el pull request. Corregís un
  texto sin historia, con «Cambio chico»: aprobás que se abra el arreglo y, al final, el pull request.
- **Sin historia,** el plan te llega siempre, también en «Funcionalidad nueva». Y abrir el arreglo es otra firma,
  `adhoc-lane`, con cualquier modo.
- **Un paso que el modo no trae no se saltea: no está.** Con «Mejora», por ejemplo, no hace falta firmar que se saltea la
  revisión a fondo (`adversarial-skip`). El pedido dice que no la tuvo.
- **Lo delicado no depende del modo.** Si el cambio toca algo delicado, el plan de un modo que lo lleva lo aprobás vos, y
  corren los revisores y la revisión a fondo. Saltearla ahí sí pide tu firma. La única excepción es el plan en la nube
  de Claude, si tu organización lo deja a la revisión ([automatic-reviews.md](automatic-reviews.md), «Dejar lo delicado a
  la revisión»).
- **Tampoco dependen del modo** las firmas de producción, las de cambiar un control y la emergencia.

Quién da cada firma, con coordinadora y sin ella, está en «Quién firma cada nivel».

## Los niveles

Cada firma tiene un nivel, según cuánto pesa lo que aprueba:

- **1 · rutina**: una decisión normal, que se deshace.
- **2 · excepción**: da por bueno algo sin verificarlo y deja deuda.
- **3 · irreversible**: no se deshace, o afloja un freno.

La coordinadora firma sola la rutina y, del nivel 2, sólo las excepciones de trámite («Qué excepciones se delegan», más abajo). Un perfil
que pone en `approvals.delegated_signing` otra firma de nivel 2 o más, por su id o por un grupo, no pasa la validación
(`scripts/ci/check-profile-levels.js`), y el lector del perfil la saca y lo avisa. Una firma de hoy que junta dos cosas
de distinto peso cuenta con la mayor. El ok de guardar delegado (`save`) no firma un cambio que toca algo de lo
sensible, así que por delegación vale 1; lo sensible se delega aparte, con `save:sensible`.

La columna «Quién la ve» dice si la firma le llega al dev de producto o sólo a quien mantiene el arnés. La columna «Se
pide hoy con» dice con qué firma de la tabla siguiente se pide hoy. Varias de hoy se juntan en una sola, y una se parte
en dos. En el perfil, los nombres de esta tabla se escriben sólo en `approvals.levels`, para subir el nivel de una firma.

<!-- generado: niveles -->
| Firma | Nivel | Quién la ve | Qué aprueba | Se pide hoy con |
| --- | --- | --- | --- | --- |
| `plan-approval` | 1 · rutina | dev y mantenimiento | aprobar el plan (nivel 2 si la historia es delicada: lo calcula risk-class, y entonces el plan y su maqueta los aprueba sólo el dueño, con su click o su «aprobado», aunque el perfil nombre plan-approval:delicada; el nivel 1 lo aprueba también el veredicto aprobado de la revisión automática, con o sin coordinadora, salvo con plan_review.routine_approval: person) | `plan-approval` |
| `save` | 1 · rutina | dev y mantenimiento | guardar: commit, push y pull requests, si ningún commit toca algo de lo sensible | `save` |
| `adhoc-lane` | 1 · rutina | dev y mantenimiento | abrir un arreglo rápido sin historia, dentro del cupo (el de riesgo bajo, sólo pruebas, documentación o guiones del arnés sin cambio de datos, lo firma la coordinadora designada por defecto; el perfil lo vuelve sólo del dueño con approvals.owner_only) | `adhoc-lane` |
| `adhoc-lane:ci-rojo` | 1 · rutina | dev y mantenimiento | abrir el arreglo de un rojo de CI de un pull request abierto, sin plan ni revisores (hasta 3 archivos, pruebas incluidas; antes de guardar corren los controles de CI en local y las pruebas tocadas; el de su propio pull request lo abre la sesión sin firma, y esta firma se pide sólo para otra sesión) | `adhoc-lane:ci-rojo` |
| `compare-waiver` | 1 · rutina | dev y mantenimiento | eximir de la comparación con main a un comando que la historia modifica (la firma la coordinadora designada por defecto; el perfil la vuelve sólo del dueño con approvals.owner_only) | `compare-waiver` |
| `refresh-after-main` | 1 · rutina | sólo mantenimiento | refirmar los controles tras traer main, sin cambio propio (ya no se pide: el guion comprueba que es lo que el dueño firmó más lo que trajo main, dice que no hace falta, y la revisión lo acepta con esa constancia) | `refresh-after-main` |
| `lost-run:particion` | 1 · rutina | dev y mantenimiento | cerrar una ejecución perdida que la partición de su historia en tandas dejó sin objeto (la firma la coordinadora designada por defecto) | `lost-run:particion` |
| `extra-round` | 2 · excepción | dev y mantenimiento | una vuelta más de revisores pasado el tope: la primera de la ejecución sale sin firma si no quedó nada abierto de seguridad o de datos; desde la segunda, la firma el dueño, con su click; no es trámite, y la coordinadora designada la firma sólo con el dueño ausente | `extra-round` |
| `save:sensible` | 2 · excepción | dev y mantenimiento | guardar cuando un commit toca algo de lo sensible | `save` |
| `adhoc-lane:datos` | 2 · excepción | dev y mantenimiento | dejar pasar un arreglo rápido que cambia de dónde sale un dato o quién lo ve, sin historia (sólo el click del dueño) | `adhoc-lane:datos` |
| `adhoc-lane:guardado-ajeno` | 2 · excepción | dev y mantenimiento | dejar pasar una vez un guardado ajeno a un camino corto que espera sus revisores (el click de una persona, o la coordinadora si el perfil se lo delega) | `adhoc-lane:guardado-ajeno` |
| `autonomy-resume` | 2 · excepción | dev y mantenimiento | volver al modo autónomo una ejecución que el control de cierre detuvo, con las vueltas en cero (el click de la persona, o la coordinadora designada por defecto, hasta 2 veces por historia o por sesión detenida) | `autonomy-resume` |
| `adhoc-lane:sobre-cupo` | 2 · excepción | dev y mantenimiento | abrir un arreglo rápido que pasa el tope de archivos del camino corto, aunque se recomienda una historia (cuentan sólo los archivos de implementación, sin pruebas ni guías) | `adhoc-lane:sobre-cupo` |
| `escape:DOD_BYPASS` | 2 · excepción | dev y mantenimiento | saltear todos los controles del commit | `escape:DOD_BYPASS` |
| `critical-waiver` | 2 · excepción | dev y mantenimiento | eximir un hallazgo crítico | `critical-waiver` |
| `runtime-waiver` | 2 · excepción | dev y mantenimiento | aceptar un criterio imposible de probar en vivo, o eximir la historia entera | `runtime-waiver`, `escape:dod_runtime_exempt` |
| `manual-test` | 2 · excepción | dev y mantenimiento | marcar un criterio como probado a mano | `manual-test`, `escape:ALLOW_DOD_EVIDENCE_WRITE` |
| `adversarial-skip` | 2 · excepción | dev y mantenimiento | saltear el pase adversarial | `adversarial-skip`, `escape:no-deep-review` |
| `atdd-skip` | 2 · excepción | dev y mantenimiento | saltear «pruebas primero» en una ejecución | `atdd-skip` |
| `review-skip` | 2 · excepción | dev y mantenimiento | contestar «skip» a la pregunta de si correr el pase adversarial sobre el código (sólo el dueño: su ventana, su click o su «aprobado») | `review-skip` |
| `lost-run` | 2 · excepción | dev y mantenimiento | dar por perdida una ejecución y cerrarla (la firma la coordinadora designada por defecto) | `lost-run`, `escape:cerrar-la-ejecucion`, `escape:cerrar-como-deuda`, `escape:rojo-esperado-de-la-matriz` |
| `escape:force-manual` | 2 · excepción | dev y mantenimiento | marcar a mano el estado de un control | `escape:force-manual` |
| `escape:trust-ran` | 2 · excepción | dev y mantenimiento | contar revisores sin constancia de que corrieron | `escape:trust-ran` |
| `escape:TYCON_TEST_GATE` | 2 · excepción | dev y mantenimiento | saltear sólo el portón de pruebas del commit | `escape:TYCON_TEST_GATE` |
| `escape:TYCON_STATUS_GATE` | 2 · excepción | dev y mantenimiento | cambiar a mano el estado de una historia | `escape:TYCON_STATUS_GATE`, `escape:cambiar-el-estado` |
| `escape:TYCON_MUTATION_CHECK` | 2 · excepción | dev y mantenimiento | saltear el chequeo de mutantes de las pruebas | `escape:TYCON_MUTATION_CHECK`, `escape:no-mutation` |
| `escape:TYCON_STORY_REVIEW` | 2 · excepción | dev y mantenimiento | saltear la revisión de la historia antes del plan | `escape:TYCON_STORY_REVIEW` |
| `escape:story-skill-bypass` | 2 · excepción | dev y mantenimiento | escribir una historia sin la skill de historias | `escape:story-skill-bypass` |
| `escape:advisors_exempt` | 2 · excepción | dev y mantenimiento | eximir una historia de los revisores | `escape:advisors_exempt` |
| `escape:red-control-test-edit` | 2 · excepción | dev y mantenimiento | editar una prueba vieja de un control que estaba en rojo | `escape:red-control-test-edit` |
| `escape:set-autonomous` | 2 · excepción | dev y mantenimiento | cambiar el modo autónomo de una ejecución | `escape:set-autonomous` |
| `designation-confirm` | 2 · excepción | dev y mantenimiento | confirmar qué sesión es la coordinadora de esta máquina | `designation-confirm` |
| `designation-set` | 2 · excepción | dev y mantenimiento | nombrar a una sesión coordinadora de esta máquina, con un click en su pestaña | `designation-set` |
| `designation-withdraw` | 2 · excepción | dev y mantenimiento | retirar a la coordinadora de esta máquina, con un click en su pestaña | `designation-withdraw` |
| `control-change` | 3 · irreversible | sólo mantenimiento | cualquier cambio de control | `control-change` |
| `escape:TYCON_NEW_NAMES` | 3 · irreversible | sólo mantenimiento | apagar el control de nombres en lo que se publica | `escape:TYCON_NEW_NAMES` |
| `emergency` | 3 · irreversible | dev y mantenimiento | la salida de emergencia: dejar pasar un comando que un freno para, con motivo y para ese comando solo | todavía no se pide |
| `escape:merge-bypass` | 3 · irreversible | dev y mantenimiento | mergear salteando la cola y la CI de main, o aflojar las políticas de la rama: un comando, nunca por delegación | `escape:merge-bypass` |
| `escape:external-pr` | 3 · irreversible | dev y mantenimiento | encolar o mergear un pull request de alguien de afuera del equipo: un comando, nunca por delegación | `escape:external-pr` |
| `escape:TYCON_PRIVATE_PR_PUBLISH` | 3 · irreversible | dev y mantenimiento | publicar un pull request del repo que entra sólo con el sí del dueño (sacarlo de borrador, prenderle el auto-completar, completarlo o votarlo a favor): un comando, con el click del dueño, nunca por delegación ni con la suspensión | `escape:TYCON_PRIVATE_PR_PUBLISH` |
| `escape:origin-change` | 3 · irreversible | dev y mantenimiento | cambiar a dónde apunta origin, a la dirección que muestra el cuadro: un comando, nunca por delegación | `escape:origin-change` |
| `escape:global-git-config` | 3 · irreversible | dev y mantenimiento | cambiar la configuración global de git (el correo, el nombre, las llaves o los alias de la persona), el cambio que muestra el cuadro: un comando, nunca por delegación | `escape:global-git-config` |
| `owner-key` | 3 · irreversible | dev y mantenimiento | la llave del dueño: suspender al instante los controles del arnés en esta máquina, hasta 7 días y en los repos que nombra (no producción, borrado ni forzado): el click del dueño en una decisión, nunca por delegación | `owner-key` |
| `escape:aflojar-el-repo` | 3 · irreversible | dev y mantenimiento | aflojar un control del repo con un renglón de su configuración: el asistente lo escribe sólo con el click del dev; a mano, en su editor, no se pide | `escape:aflojar-el-repo` |
<!-- fin: niveles -->

`emergency` todavía no tiene una firma de hoy que la pida: se da con `harness.js sign emergency --reason "<por qué>"
--request <número>` (el número lo da el cartel del freno) o `--commit`, en la terminal de la persona
(guides/safety-guard.md, «Saltear el freno»). `escape:TYCON_SAFETY_OFF`, `escape:TYCON_PROD_LINT` y
`escape:TYCON_NO_DEEP_REVIEW` ya no están en las tablas: no apagaban nada (el freno anota la variable y la deja sin
efecto) y nada las pedía. La salida de los dos frenos es la emergencia, y saltear la revisión a fondo lo firma `adversarial-skip`.
Quedan en la lista de firmas retiradas: un perfil del equipo que las nombra en `approvals.owner_only` se sigue leyendo,
sin ellas y con un aviso.

### Lo que firma la coordinadora sin que el perfil lo diga

Tres firmas dejaron de ser del dueño: **eximir un comando de la comparación con main** (`compare-waiver`), **dar por
perdida una ejecución** (`lost-run` y su forma `lost-run:particion`) y **volver al modo autónomo** (`autonomy-resume`). Las firma la coordinadora designada aunque
el perfil no las nombre en `approvals.delegated_signing`. Sin coordinadora, las firma la persona que trabaja, con su click. Volver al modo autónomo la coordinadora lo hace hasta 2 veces por historia, y también por sesión
(aunque la sesión cambie de historia): la tercera espera a una persona, para que el tope de vueltas siga frenando.
Una sesión nueva que abre la misma historia con otro número y otra ruta arranca su cuenta de cero, pero también su
corrida, con los controles y la revisión a fondo. Lo que deja de firmar el dueño no vuelve a él.

**El camino corto de riesgo bajo** (`adhoc-lane`) también lo firma la coordinadora designada sin que el perfil lo nombre,
sólo si es de riesgo bajo: pruebas, documentación o guiones del arnés, sin producción, sin cambio de datos, sin frenos ni
listas de excepciones y sin seguridad. Lo decide la máquina mirando los archivos de la lista (`clasificarCarril`), no lo
declara el agente, y la clasificación (`bajo`, `comun` o `alto`, con su motivo) queda escrita en el carril y en
`adhoc.log`, para auditarla. Lo de riesgo alto, o el código de un producto, lo abre una persona; un perfil que nombra
`adhoc-lane` en `approvals.delegated_signing` le deja a la coordinadora también el código sin riesgo alto, como antes.
**En los repos del arnés** que nombra `team-repos.json` (la lista entera, cada repo reconocido por su `origin`), la
coordinadora lo abre por delegación aunque sea de riesgo alto: producción, quién firma, el perfil, los frenos o el
instalador (decisión 98 del dueño). No sale aviso por los canales: queda el renglón `ADHOC_NOTICE_LOGGED` en
`adhoc.log`, con la regla y el archivo, que cuenta el parte diario, y la coordinadora se lo nombra al dueño en el chat.
Sin el renglón escrito, no se abre. Abierto así, la sesión escribe y guarda lo sensible que nombra su lista, con la misma
medida y sin depender del modo suspendido; lo sensible que la lista no nombra sigue frenado. Siguen igual la lista, las pruebas, los revisores y la revisión a fondo que pide; la entrada a
main la firma el dueño. En duda (un repo que no se ubica, `team-repos.json` que no se lee, una lista que mezcla un
producto, un riesgo que no se pudo medir), lo abre una persona. En un producto no cambia nada.
**De 6 a 8 archivos de programa** (más que el cupo delegado del perfil, sin pasar el tope) también los abre la coordinadora
en esos repos, y ella puede sacar un archivo de una lista ya firmada que no pase el tope. Si la lista toca producción o
datos, las dos cosas las da una persona: cuentan producción y su freno, un despliegue, una migración, permisos, pagos,
secretos, la regla de quién ve qué en el sitio y `team-repos.json`. Con 5 archivos o menos, o con más del tope, lo de
producción del arnés sigue como dice el párrafo de arriba. Una organización lo vuelve sólo del dueño con `adhoc-lane` en `approvals.owner_only`. Un agente sigue sin poder abrirse solo
un carril: lo pide la coordinadora para otra sesión.

Siguen las otras llaves de la delegación: la máquina en `approvals.delegated_machines`, la coordinadora confirmada, y
pedidas por ella para otra sesión, nunca para sí. Ninguna sale sola como trámite. Para que una vuelva a ser sólo del
dueño, va con su id en `approvals.owner_only` del perfil, sin tocar el código.

### Qué excepciones se delegan

Fuera de esas cuatro, ninguna se delega sola: cada una va con su nombre en `approvals.delegated_signing` del perfil del equipo (un grupo de
antes, como `escape-phrases`, no las trae), y vale con las mismas llaves que la rutina: la máquina en
`approvals.delegated_machines`, la coordinadora confirmada por el dueño, y pedida por ella para otra sesión, nunca para
sí. Queda en el registro con vía «delegación», como las de nivel 1. Lo que el perfil sube a 3 con `approvals.levels`
vuelve al dueño.

El plan de una historia delicada no está en esta tabla: su plan y su maqueta los aprueba sólo el dueño, con su click o su
«aprobado», aunque el perfil nombre `plan-approval:delicada`. Un perfil que la nombra sigue siendo válido; la forma no
delega nada.

| Se delega, si el perfil la nombra | Cómo la firma la coordinadora |
|---|---|
| `save:sensible`: guardar cuando un commit toca algo de lo sensible | con `save` (`approve-save --for-session`), con la historia limpia y el aviso entregado al dueño |
| `lost-run`, `autonomy-resume`: éstas sin que el perfil las nombre | con el comando de la firma y `--for-session <sesión>`. Sólo `lost-run` se desvía: si la sesión la pide para sí (`restore`), el freno la manda a la coordinadora; `autonomy-resume` la pide siempre la coordinadora para otra sesión |
| `manual-test`, `critical-waiver`, `escape:force-manual`, `escape:trust-ran` | con el comando de la firma y `--for-session <sesión>`; si la sesión la pide para sí, el freno la desvía a la coordinadora |
| `escape:ALLOW_DOD_EVIDENCE_WRITE`, `escape:cambiar-el-estado`, `escape:red-control-test-edit` | `marker.js sign-file <firma> <archivo> --for-session <sesión>`: deja la constancia que usa el Edit o Write de esa sesión |
| `adhoc-lane:guardado-ajeno` | `marker.js adhoc allow-foreign-save --for-session <sesión>` |
| `escape:TYCON_STATUS_GATE`, `escape:set-autonomous`, `escape:cerrar-la-ejecucion`, `escape:cerrar-como-deuda`, `escape:rojo-esperado-de-la-matriz` | el perfil las acepta, pero su comando corre sólo en la sesión que trabaja y la coordinadora no tiene cómo firmarlas desde su pestaña: hasta que tengan esa vía, las sigue aprobando una persona. Una ejecución perdida la cierra la coordinadora con `lost-run` |

**Una firma sobre un archivo, para otra sesión.** La coordinadora no escribe en los repos. Por eso una firma sobre un
archivo de un repo (`marker.js sign-file <firma> <archivo>`) la pide siempre para la sesión que lo va a escribir, con
`--for-session <sesión>` al final. Las de trámite salen solas. Las que son sólo del dueño, como
`escape:dod_runtime_exempt`, `escape:advisors_exempt` o `escape:story-skill-bypass`, le llegan en la pestaña de la
coordinadora: no tiene que ir a la de la sesión. La constancia la usa sólo el próximo Edit o Write de esa sesión sobre
ese archivo, una vez y sin vencimiento. Sin `--for-session`, o con la sesión de la coordinadora, el freno y el
guion la niegan antes del cuadro: a nombre de la coordinadora no le serviría a nadie. El aviso nombra la sesión que trabaja en la copia del archivo y da el
comando exacto.

Quedan sólo del dueño, aunque un perfil las liste: `control-change` y todo el nivel 3 (`escape:TYCON_NEW_NAMES`,
`emergency`, `escape:merge-bypass`, `escape:external-pr`, `escape:TYCON_PRIVATE_PR_PUBLISH`, `escape:origin-change`, `escape:global-git-config`, `owner-key`); `designation-set`,
`designation-confirm` y `designation-withdraw`; `adhoc-lane:datos`; `adhoc-lane:sobre-cupo` fuera de los repos del arnés (en
ellos, ver «Pasar el tope» más abajo); `escape:DOD_BYPASS`; `adversarial-skip` (con
`escape:no-deep-review`); `atdd-skip`; `escape:TYCON_TEST_GATE`; `escape:story-skill-bypass`;
`escape:dod_runtime_exempt`; `escape:advisors_exempt`; `runtime-waiver` (aceptar un criterio imposible de probar
en vivo: tampoco sale como trámite).

La firma de una exención (`escape:dod_runtime_exempt`, `escape:advisors_exempt`) deja además su constancia en el repo de
la historia, en `.tycon/exemptions.jsonl`, y se commitea con ella: el portón del commit y el de CI frenan una exención
que se agrega sin su renglón, se haya escrito por donde se haya escrito. Ese archivo no se escribe a mano.

### El modo suspendido

El dueño puede suspender por unos días los controles que más esperan, en los repos que elige. Va en el perfil del equipo,
y sólo ahí:

```json
"approvals": { "suspended_until": { "until": "AAAA-MM-DD", "repos": ["tycon-harness"] } }
```

Mientras la fecha no pasó (cuenta el día entero), en esos repos:

- la coordinadora designada firma por delegación cualquier firma, de cualquier nivel, también lo de `approvals.owner_only`.
  Siguen las otras llaves: la máquina en `approvals.delegated_machines`, la designación confirmada, y pedida para otra sesión;
- la revisión a fondo no corre (`guides/automatic-reviews.md`, «Matriz 2»).
- una que se lanza igual (un Workflow, un agente adversarial o la del pipeline) no pide turno ni reserva: espera sólo
  si la memoria libre está debajo de su piso;
- en la máquina no frenan el turno pesado para correr pruebas ni el paso «Preparar el pull request» antes de empujar, con
  su matriz de cierre y el banco que ella pide. Lo que queda es la CI del pedido y el click del dueño para mezclar. Cada
  freno que deja pasar lo dice en una línea y lo anota; `node scripts/lib/suspension.js report` arma el informe para
  decidir al vencer: los rojos de la CI que un freno salteado habría atajado y los minutos entre el último commit y el
  empuje, por sesión.

Siguen siendo del dueño aun suspendido: la emergencia, mergear salteando la CI, el pedido de alguien de afuera, cambiar origin o la configuración global de git, y
nombrar, confirmar o retirar a la coordinadora. Tampoco cambia lo que la CI pide con el cuadro del dueño (el cambio de
control y las exenciones). El freno de producción y el de borrados y empujes forzados no cambian.

El repo se reconoce por el nombre de su origin, no por su carpeta. En los demás repos todo sigue igual. La fecha vale a 7
días o menos de hoy: más lejos, el perfil no pasa la validación (`scripts/ci/check-profile-levels.js`) y no suspende
nada. Al pasar la fecha todo vuelve solo; la opción escrita no hace nada y se puede borrar cuando se quiera. La regla vive
en `scripts/lib/suspension.js`.

#### La llave del dueño

Lo mismo, en un minuto y sin pedido al perfil: la llave del dueño suspende los controles en **esta máquina**, con las
mismas reglas (hasta 7 días, en los repos que nombra, y producción, borrados y empujes forzados siguen igual). La pide
una sesión con una decisión con código, y se pone con el click del dueño en el cuadro:

```bash
node scripts/lib/owner-decisions.js request owner-key -- on --until <AAAA-MM-DD> --repos tycon-harness
```

La firma `owner-key` es sólo del dueño: su click en el cuadro (en Codex, su terminal: `owner-key.js on … --terminal`); nunca la
ventana, un «aprobado» escrito ni la coordinadora, tampoco con la suspensión puesta. Queda en
`~/.tycon/state/owner-approvals/llave.json` (la carpeta que el freno de escrituras protege), se anota en
`~/.tycon/state/suspension/llave.jsonl` y en el registro de firmas, y se avisa por los canales de la sesión. Vale sólo
en la máquina del click: en otra, otro click. `owner-key.js status` dice si hay llave; `owner-key.js off` la saca antes
de la fecha, sin firma. Los frenos que miran la suspensión miran el perfil y la llave juntos.

## Quién firma cada nivel

Quién firma lo contesta un solo lugar, `scripts/lib/who-signs.js` (`quienFirma`), y `scripts/lib/rule-places.json` lista
los lugares que le preguntan: la CI frena uno que deje de preguntarle o uno nuevo que lo decida por su cuenta.

El nivel que rige es el mayor entre la tabla de arriba y lo que suba el perfil (`approvals.levels`). Quién lo firma
depende de dos cosas: si tu máquina tiene coordinadora, y si estás para contestar. Buscá en la fila lo que hay que
firmar, y en la columna tu situación:

| Nivel | Lo que hay que firmar | Sin coordinadora, estás | Sin coordinadora, no estás | Con coordinadora, estás | Con coordinadora, no estás | La revisión automática |
|---|---|---|---|---|---|---|
| 1 · rutina | **Abrir el pull request** (`save`): los pull requests y el push a una rama compartida; el commit y el push a tu rama de trabajo no se firman. Es rutina porque se deshace; si un commit toca algo sensible, pasa a `save:sensible`, de nivel 2. | vos | espera | la coordinadora \* | la coordinadora \* | no aplica |
| 2 · excepción | **Pedir otra revisión pasado el tope** (`extra-round`). La primera vuelta extra de la ejecución sale sin firma, si hay algo que revisar y no quedó nada abierto de seguridad o de datos (desde la tercera vuelta, con su nota de repensar). Desde la segunda la firma el dueño: pasado el tope, la coordinadora no firma sola un cambio de código, salvo con el dueño ausente, para que la ejecución no espere días. Una vuelta extra autorizada que no lanzó a ningún revisor se vuelve a pedir sin otra firma; con uno solo lanzado, ya cuenta. Sin su firma, lo cambiado vuelve a lo revisado o va a una historia de arreglo, y una vuelta sin código se cierra sola. | vos | espera | vos (también en la pestaña de la coordinadora) | la coordinadora, por delegación | no aplica |
| 1 · rutina | **Aprobar el plan** (`plan-approval`) de una historia que no es delicada. Es rutina porque decide qué se construye antes de construirlo, y se cambia. | la revisión que lanza la propia sesión, si da aprobado \*\*; si no, vos | la revisión que lanza la propia sesión, si da aprobado \*\*; si no, espera | vos, o la coordinadora, sólo con el veredicto aprobado de la revisión que ella lanza \*\* | la coordinadora, sólo con el veredicto aprobado de la revisión que ella lanza \*\* | su «aprobado» es lo único con que se aprueba sin vos: con coordinadora la lanza ella; sin ella, la propia sesión. Con `plan_review.routine_approval: person`, aprobás vos siempre |
| 1 · rutina | **Eximir un comando de la comparación con main** (`compare-waiver`): un comando que la historia modifica y que no se puede comparar con su versión de `main` (por ejemplo, porque usa la red). La firma la coordinadora, aunque el perfil no la nombre; sin coordinadora, la persona que trabaja. El perfil la vuelve tuya con `approvals.owner_only`. | vos | espera | la coordinadora \*, o vos | la coordinadora \* | no aplica |
| 2 · excepción | **Aprobar el plan de una historia delicada** (`plan-approval` cuando `risk-class` dice `delicate`), con su maqueta | vos, con tu click o tu «aprobado» | espera | vos, con tu click o tu «aprobado» (también en la pestaña de la coordinadora); sin eso, nadie, aunque el perfil nombre `plan-approval:delicada` | espera | ataca el plan y avisa; su «aprobado» nunca aprueba un plan delicado |
| 2 · excepción | **Saltear un control** o aceptar un problema grave sin arreglarlo (`critical-waiver`, `escape:…` y las demás de nivel 2) | vos | espera | vos; las de trámite, la coordinadora \* si el perfil las delega (ver «Qué excepciones se delegan») | espera; las de trámite, la coordinadora \* si el perfil las delega | no aplica |
| 2 · excepción | **Aceptar un criterio imposible de probar en vivo** (`runtime-waiver`). Antes de la ventana, el arnés te muestra el criterio en pantalla: su texto, por qué no se puede probar en vivo y qué prueba lo cubre. | vos | espera | vos; la coordinadora \* sólo si el perfil la delega | espera; la coordinadora \* sólo si el perfil la delega | no aplica |
| 2 · excepción | **Marcar un criterio como probado a mano** (`manual-test`) | vos | espera | vos; la coordinadora \* sólo si el perfil la delega | espera; la coordinadora \* sólo si el perfil la delega | no aplica |
| 3 · irreversible | **La emergencia** (`emergency`): pasar por encima del freno de seguridad | vos, en tu terminal | espera | vos, en tu terminal | espera | no aplica |

- **Vos**: aprobás sin terminal. En una pestaña que pide permisos te aparece la ventana de permiso; en una que no pide, o
  en una sesión de fondo, aprobás con un click en el cuadro de opciones o con un «aprobado» escrito (ver «Aprobar sin
  terminal»). En Windows, siempre con el click o el «aprobado»; si el click no se pudo comprobar, el cuadro sale otra vez (ver «En Windows»). **La coordinadora**:
  la firma ella, sin molestarte; en Windows no hay delegación. **Espera**: nadie firma; el trabajo queda frenado en ese
  paso hasta que alguien firme, y no se rompe nada.
- \* **La coordinadora** firma sin ventana sólo lo que el perfil pone en `approvals.delegated_signing`, en las máquinas de
  `approvals.delegated_machines`, y sólo con la designación confirmada por el dueño (`designation-confirm`: con un click en
  la pestaña de la sesión designada; ver «Aprobar en nombre del dueño»). Si la firma no está delegada, tu máquina no está en la lista o nadie confirmó la designación, la
  fila es igual que sin coordinadora. Lo que queda en 2 o más sale de esa lista, salvo las excepciones de trámite («Qué
  excepciones se delegan»); lo que queda en 3, siempre. Una designación de otra sesión anotada después y
  sin confirmar no desplaza a la confirmada: firma la confirmada hasta que el dueño confirme la otra.
- \*\* **El plan de rutina, con y sin coordinadora**: cuándo corre la revisión automática lo dice la matriz de la
  organización (`plan_review`, `guides/automatic-reviews.md`): en una delicada corre siempre; en una de rutina se
  le pregunta al dueño y, si el dueño está ausente, se revisa sin preguntar, se espera o se sigue sin revisión. Las tres
  salidas de una revisión: **aprobado** (también «aprobado con notas»: sólo un defecto rechaza), **rechazado** y
  **sin veredicto**. Con coordinadora, ella lanza la revisión (`marker.js plan-review --for-session <sesión>`) y aprueba en
  nombre del dueño sólo con «aprobado» sobre ese mismo plan, con `plan-approval` delegado. Sin coordinadora, la lanza la
  propia sesión (`marker.js plan-review`, sin `--for-session`), y con «aprobado» sobre ese mismo plan `complete-step
  approve-plan` cierra sin click: el mismo aprobado alcanza con y sin coordinadora. Con
  `plan_review.routine_approval: person` (o su nombre viejo, `plan_review.coordinator_approves: false`) un plan de rutina
  lo aprueba siempre una persona, con cualquier modo de trabajo. Sin esa opción, si alcanza con la revisión lo dice el
  modo elegido (`guides/work-modes.md`). Rechazado o sin veredicto, el plan espera a una persona. Una revisión informativa (la
  de la propia sesión en una historia delicada o con `person`) sólo informa y nunca firma
  (`steps/step-04-approve-plan.md`).
- **Con tu aprobación escrita, la firma es tuya, también en lo delicado.** Donde la ventana no llega, o cuando la coordinadora
  firmaría por delegación, vale tu click en el cuadro de opciones o tu «aprobado» tipeado. Gana a la delegación: un plan
  delicado o un guardado que toca algo sensible pasan, y quedan a tu nombre. El camino por defecto es el cuadro: la
  pregunta la arma el freno (qué se aprueba, qué pasa si sale mal y el sello «firma <id> · sesión <id> · código <huella
  del comando>»), se la da al agente al negar el comando, y el agente la muestra sin cambiarle una letra. Se compara
  entera: otra pregunta no firma nada. El «aprobado» queda para cuando el cuadro no se puede mostrar: lo último que te
  dijo el agente tiene que traer ese sello y no nombrar otra sesión. Cada aprobación sirve una vez, para ese comando, y
  vence a los 30 minutos. Sin ella, la coordinadora sigue frenada en lo delicado. Si un click no contó y la delegación
  firmó igual, el comando lo dice.
- **Todo se aprueba sin terminal salvo dos cosas**: la salida de emergencia y el `sudo` del freno de producción. Esas
  siguen en tu terminal porque no tienen vuelta atrás. Apagar el freno de seguridad o el control de producción ya no se
  firma: sus dos variables ya no apagan nada, y la salida de los dos es la emergencia. Lo demás, la
  terminal es opcional: la columna «Firmarla en la terminal» dice cómo, si la preferís.
- **Los frenos no le dan la terminal a la sesión.** Lo que lee el agente al negarse una firma dice el cuadro, no el
  comando de tu terminal: un agente que no podía mostrar el cuadro te pasaba ese comando. Si la sesión es de fondo y el
  pedido no entró a tu lista de firmas, el cuadro se muestra en su pestaña: lo contestás ahí o por control remoto, y la
  coordinadora se entera de qué se decide. La terminal sigue en el mensaje sólo donde el click no se puede comprobar: la
  emergencia, Codex, una sesión sin pantalla (`-p`), y en Windows como último recurso, después de lo que la evita (la
  consola PowerShell, sin Git Bash, sin poder leer los procesos o sin la herramienta en el árbol). Un click de Windows
  que no se pudo comprobar no lleva a la terminal: el cuadro sale otra vez (ver «En Windows»). El cartel de una firma sobre un archivo (la evidencia, una exención, la prueba de un control) también
  dice sólo la ventana o el cuadro, y la pestaña de la coordinadora. Si igual una coordinadora te pasa un comando de firma por terminal, o una sesión se lo manda a ella, el
  aviso de su turno siguiente lo dice (`scripts/lib/terminal-offer.js`).
- **Con una coordinadora confirmada y viva, todo te llega por ella.** Lo que pide cualquier otra sesión, de fondo o en
  una pestaña común, va a su lista: una firma no abre la ventana de permiso en la pestaña de la sesión, y una pregunta
  (los hallazgos, un plan, una duda) se le manda a la coordinadora. Ella te la muestra en su cuadro. La lista de firmas
  queda prendida mientras haya coordinadora, aunque el perfil la tenga apagada. Una pregunta no vuelve a la pestaña de
  la sesión aunque la coordinadora tarde: la ve en el aviso de cada turno mientras no la resuelve. Sin coordinadora,
  cada sesión pregunta en su pestaña, como siempre. Lo de rutina en una pestaña sin permisos sigue «hecho y avisado».
- **Una aprobación dada en la pestaña de la coordinadora** vale para otra sesión sólo si la coordinadora está confirmada y
  el proceso de su herramienta que la anotó sigue vivo. La de un cambio de control (`control-change`) es distinta: vale
  sólo en la pestaña donde hiciste el click. Si fue en la de la coordinadora, la firma la completa ella ahí, y la sesión
  que la pidió sólo guarda el resultado. Si Claude Code no la deja, te lo dice ahí mismo: no se firmó nada, la firma sigue
  en tu lista y nadie la completa por otro lado. Si después decís que no, tu «Sí» sin usar queda anulado (T-2482).
- **El registro de las aprobaciones** (`owner-approvals/` en la carpeta de estado, con lo gastado en `usadas/`) no se
  escribe, mueve ni borra por Edit, Write ni la consola. El click no vale si un gancho ajeno escucha el cuadro: se buscan
  en las capas de configuración (también `managed-settings.d/` y `--settings`), en los plugins (`hooks.json`, los ganchos
  de su `plugin.json`, `--plugin-dir`) y en el encabezado de skills y agentes. Lo que no ve: las banderas de una sesión de
  fondo, porque su proceso no las muestra.
- Con coordinadora, ella puede pedir algunas de nivel 2 (eximir un crítico, un criterio que no se prueba en vivo): las
  contesta una persona, salvo las excepciones de trámite que el perfil le delega («Qué excepciones se delegan»).
- **Si tu push ya despliega algo** (en tu equipo, subir a una rama dispara un despliegue), quien administra puede subir
  «Abrir el pull request» a nivel 2 desde el sitio: entonces lo firma siempre una persona.
- **Espera** quiere decir que nadie firma. El sistema no mira la hora: pide la firma igual y, si nadie contesta, la
  sesión queda frenada en ese paso.
- **La emergencia** (`emergency`) es la única salida para pasar por encima del freno de seguridad: la persona la firma en
  su terminal con `harness.js sign emergency`, con su motivo (cómo, en el párrafo de arriba). La terminal muestra qué se
  firma y pregunta «¿Firmás? (s/n)»: firma con `s`, `si` o `sí`, y cualquier otra respuesta es «no». En Windows se abre una
  ventana nueva y ahí se escriben tres palabras al azar. El agente no la puede correr. No tiene cuadro: no se
  firma con un click, ni por delegación.
- En los repos del arnés, el dueño ocupa el lugar del dev (ver «Quién aprueba»).
- «En la ventana» vale para Claude Code. Codex no tiene ventana de permiso, y el click y el «aprobado» no valen ahí: en
  Codex todo se firma en la terminal (`guides/safety-guard.md`, y abajo, «En Codex»).

## Aprobar sin terminal

Con `approvals.signature_list` en `on`, lo que el freno niega con su cuadro a la propia sesión queda anotado, y al volver la
persona se lo pasan de a uno con ese mismo cuadro. La lista no firma nada: un click vale por lo que pregunta el freno cuando la
sesión que lo pidió repite el comando (un cambio de control lo completa la coordinadora en su pestaña). Lo delegado, lo irreversible y lo que corre otra sesión no dejan renglón. El detalle:
`guides/coordination.md`, «La lista de firmas».

**Un permiso no es una firma.** Con una coordinadora confirmada, el permiso que pide una sesión de fondo en modo normal
también llega como cuadro a su pestaña, con el pedido entero (`scripts/hooks/permission-relay.js`). Lo aprueba sólo tu
click en ese cuadro, para ese pedido y una vez: la coordinadora nunca, ni por delegación (`approvals.delegated_signing` no
lo cubre), ni con un «aprobado» escrito. Sin tu respuesta vuelve la ventana de siempre. El detalle:
`guides/coordination.md`, «El permiso de una sesión de fondo, como cuadro».

Con Claude Code, la mayoría de las firmas no piden la terminal. El camino depende de la pestaña:

- **La pestaña pide permisos:** te aparece la ventana de permiso y contestás «Sí». Ahí escribir «aprobado» no firma nada,
  salvo que la coordinadora la firmaría por delegación: entonces gana tu aprobación.
- **La pestaña no pide permisos, o la sesión corre de fondo:** la ventana no le llega a nadie seguro. Vale tu click en el
  cuadro de opciones o tu mensaje «aprobado». Sin eso, el freno niega el comando y le dice al agente cómo pedírtelo; lo
  de rutina en una pestaña sin permisos se hace y se avisa (ver «Lo de rutina en una pestaña sin permisos»).
- **En Windows:** siempre el click o el «aprobado», y la ventana de permiso no firma (ver «En Windows»).

**El plan se aprueba con el cuadro.** Si el plan trae «Qué hace» y «Archivos», el cuadro de su firma muestra qué hace,
cuántos archivos toca y de qué zonas, y dónde está el plan completo, y tu click cuenta como plan visto: no hace falta que el agente lo pegue antes en la conversación.
El plan entero te lo muestran si lo pedís. Vale sólo el click para contar como plan visto: un «aprobado» escrito, la
ventana de permiso o la terminal no muestran esas secciones. Un plan sin esas dos secciones sí tiene que estar entero en
la conversación.

**A distancia, igual.** Si la sesión tiene el control remoto encendido, el cuadro lo podés contestar desde claude.ai o
desde el teléfono, en la sesión que firma o en la coordinadora: tu click firma el plan, también el de una historia
delicada. Es el mismo cuadro con la misma prueba: la pregunta la arma el freno, el agente no puede contestarla, el click
sirve una vez para ese plan y no vence. Está probado el click desde el teléfono y, desde el 6/12/2026,
también desde claude.ai en un navegador: el dueño firmó así el cuadro de un cambio de control y la constancia quedó
escrita. Tu «aprobado» escrito sobre esa pregunta también sigue valiendo.
Lo que hoy sólo se firma en la terminal (la emergencia) sigue ahí, con o sin control remoto. Las demás firmas de nivel 3
(`control-change`, `escape:TYCON_NEW_NAMES`, `escape:merge-bypass`, `escape:external-pr`, `escape:TYCON_PRIVATE_PR_PUBLISH`, `escape:origin-change` y `escape:global-git-config`) se aprueban como en la
máquina, así que también a distancia.

El riesgo que se acepta: quien tenga tu cuenta de claude.ai o tu teléfono con la sesión abierta puede contestar el
cuadro o escribir «aprobado», y el arnés no distingue si fuiste vos. Por eso:

- **Cada renglón del registro de firmas (`signatures.jsonl`) trae `remote_control`.** `true` si el proceso donde
  contestaste tenía el control remoto encendido en ese momento, `false` si no, y `null` si no contestó una persona
  (delegación, revisión, hecho y avisado, un comando) o no se pudo saber. Un renglón escrito antes de que existiera el
  campo se lee como `null`. Quiere decir «tenía el control remoto encendido», no «la respuesta llegó del teléfono»: la
  respuesta no dice desde qué aparato se dio, y con el control remoto encendido también podés contestar en la máquina.
- **Cada firma tuya con el control remoto encendido, o de la que no se pudo saber, te llega como aviso** por los canales
  de la sesión: qué se firmó, para qué sesión, por qué vía y a qué hora. Si no la diste vos, te enterás en el momento.
  También avisan las firmas que aprueba el freno con tu click o tu «aprobado», aunque no dejen renglón en el registro. Lo
  que aprobás en la ventana de permiso de una de ésas no pasa por el arnés y no avisa. Si el aviso no sale, la firma
  queda dada: se dice en pantalla o, si la aprobó el freno, en `hook-errors.log`.

Lo que tiene que cumplir esa aprobación:

- **Sirve para una sola firma y no vence.** Un comando que pide dos firmas no la usa. Lo que aprobás vale hasta que se
  usa, para el comando exacto que contestaste: no hay que apurarse ni repetirlo porque pasó el tiempo.
- **La pregunta la arma el freno.** Se la da al agente al negar el comando, con el sello «firma <id> · sesión <id> · código
  <huella>», y el agente la muestra sin cambiarle una letra. Tu click vale sólo con esa pregunta entera. Tu
  «aprobado» vale si lo último que te dijo el agente trae ese sello y no nombra otra sesión.
- **La pregunta dice qué aprobás, y se lee en un teléfono.** En este orden: lo que se aprueba («¿Eximir un hallazgo
  crítico de los revisores?»), la historia (con su título si tiene hasta 80 letras) y la sesión por sus 8 primeras
  letras, qué hace en 2 renglones de hasta 140 letras, cuántos archivos toca y de qué zonas («11 archivos: 6 de código,
  4 pruebas, 1 historia»: los nombres de los archivos van al detalle), dónde está lo completo dicho en palabras («el
  plan, en la carpeta de la ejecución», «el informe de hallazgos de la ejecución», «la historia 8.275»), qué pasa si sale
  mal con esa firma y, al final, la cita de la sesión. En castellano llano: lo que cuenta la sesión se ve sin rutas, sin
  los nombres de archivo que el arnés reconoce (guiones, configuración, guías) y sin códigos de regla; el comando que una
  fuente pone al final de un renglón no se ve, y el cuadro dice «el comando, en el detalle». Ninguna frase se corta con «…»: lo que se corta dice
  «(sigue en el detalle)». Dos cosas se ven tal cual, porque son lo que firmás: lo que se aprueba (una dirección, un
  archivo o una clave que esté ahí no se cambia por otra palabra) y, cuando la fuente lo da ya en palabras, «Qué hace».
  Así va el guardado ajeno y así van las firmas sin fuente propia. La pregunta entera, con su sello, entra en 600 letras
  (la única excepción es la sentencia contra producción, que se ve entera y tal cual): para entrar se achica en orden (el
  título, la cita, «Qué hace» a un renglón, la revisión sin sus notas, los criterios en tramos); si igual no entra, salen
  al detalle los archivos y la revisión, se acorta «si sale mal», y en un cuadro con opciones se acortan las opciones y
  recién al final sale «Qué hace». Lo que sale entero, la pregunta lo nombra («En el detalle: los archivos, la revisión
  automática»). Nunca saca lo que se aprueba, la sesión, los criterios ni el sello; «si sale mal» se acorta, y sólo cede
  entero cuando no entra lo que se aprueba dicho en palabras (a dónde empuja un guardado, sobre qué actúa un pedido). Lo que no entra va al
  **detalle**, que owner-next imprime debajo de la pregunta y nunca va dentro del cuadro: mostralo si lo pedís.
- **Ninguna firma se da a ciegas, y ninguna con una frase que pueda ser falsa.** Una firma sin fuente propia dice sobre
  qué actúa el pedido. Un pedido a un guion de firma del arnés se dice en palabras: «Sobre la historia 8.3, el comando
  «npm run lint»; motivo: «…»», «Prepara la prueba con navegador, sobre la historia …». Sólo si se lee con seguridad (un
  subcomando, cada opción conocida con su valor, ninguna palabra de más); si no, el comando. Cualquier otro comando (un
  escape, un merge por la plataforma) se muestra tal cual, entre comillas, como se escribió y sin acortarle las rutas («El
  comando, tal cual: «…»»): leer un comando de consola para armar una frase se probó y se sacó, porque la frase podía
  decir otra cosa que lo que corre. Si el comando es largo para el cuadro, o tiene más de un renglón o un carácter que
  no se ve (en un renglón se leería distinto), el cuadro no lo muestra a medias: manda a leerlo entero en el detalle, que lo trae con cada salto a la vista. El
  comando entero queda siempre en el detalle. Si el pedido no nombra nada, el cuadro también lo dice («el pedido no
  nombra otra cosa»). El guardado ajeno dice en un renglón a qué servidor, repo y rama empuja (todos los destinos, si
  son varios), cuántos hooks y ajustes de la máquina corren al guardar, y el commit. Es lo último que se acorta: antes
  cede «si sale mal», que pasa entero al detalle («Si sale mal: en el detalle»). Si igual no entra (dos destinos y una
  rama de nombre muy largo), el renglón dice que sigue en el detalle. Lo que guarda, entero y tal cual, va al detalle y
  a un archivo de la máquina que el detalle nombra.
- **El cambio de controles se aprueba con un click**, como las demás firmas de la máquina. La CI sigue
  siendo la segunda llave: un pedido que cambia un control pide la constancia de `control-change`, y sin ella sale en
  rojo. Antes del cuadro, la sesión te muestra la salida de `run-base-controls.sh pending` y el diff de esas rutas; nada
  lo frena, es lo que se espera de ella. El cuadro dice qué cambia, por qué y el riesgo, con lo que escribió la sesión en
  sus commits; cuántos archivos toca y de qué zonas va en el detalle. En una máquina con el arnés instalado, la firma va
  con el guion del instalado: si la sesión la pide con el de una copia, la ventana la niega antes de pedirte el click y
  le da el mismo comando con la ruta del instalado. Así tu click no se gasta en un comando que otro freno no deja correr
  (T-582).
- **El cambio de controles se explica primero.** El cuadro de `control-change` dice, después de lo que se aprueba, qué
  cambia en el comportamiento del control (qué deja de frenar, qué empieza a frenar), por qué y el riesgo concreto de ese
  cambio. Lo escribe la sesión que hizo el cambio, en sus commits, con tres renglones: `Cambia-control: …`,
  `Por-que: …` y `Riesgo: …`. El freno los lee de los mismos commits que firma, y su texto entra en el código del sello:
  si la explicación cambia, tu click ya no vale. La firma con la lista de archivos y sin base (la que pide el banco de
  la base) los lee de los commits de la rama, desde donde salió de main, sin los que trajo al mezclar main. Y antes de
  darte el cuadro, el freno compara esa lista con la punta del pedido: si no coinciden, no hay cuadro, y la sesión pide
  el comando de nuevo (T-976). Antes, el guion la negaba recién después de tu click. Esa misma firma cubre también los
  archivos de control del pedido: cuando el banco la pide, `pending` da un solo comando y no dos, y la revisión la acepta
  para los controles mientras cada archivo siga como lo firmaste (T-2190). Si el cambio no explica nada, el cuadro lo dice («el cambio no explica
  qué hace, por qué ni su riesgo») en vez de rellenar; si falta uno de los tres, dice «el cambio no lo dice». El cuadro
  muestra el estado final: de cada renglón, lo que dice el commit más nuevo que lo declara, en un renglón corto, sin
  nombres de archivo ni códigos de regla. Por eso la sesión reescribe la explicación ENTERA en cada vuelta (lo que el
  pedido cambia en total, no sólo lo que suma esa vuelta). Las explicaciones de las vueltas de antes van a un archivo,
  con su ruta en el detalle. Si una vuelta de antes declaró un riesgo ALTO y la última no, el cuadro lo dice igual. Y si
  declaró otro riesgo que no es bajo y el renglón final no lo repite tal cual, el cuadro lo cita corto («una vuelta
  anterior declaró otro riesgo: «…»») y dice cuántos más hay. Al lado de «Hay N explicación(es) anterior(es)» dice
  cuántas son de commits con cambios: ésas explican otro cambio, no una redacción vieja. La sesión se entera antes de
  pedirte la firma: `run-base-controls.sh pending` y el rojo de la revisión le piden la explicación entera en un commit
  vacío, con cada riesgo de antes que siga valiendo repetido tal cual; con eso el aviso se apaga. La
  sesión, cuántos archivos y líneas toca, dónde está el diff y el «si sale mal» de siempre van al detalle. Este cuadro
  no pasa las 600 letras, con el sello: una pregunta más larga puede cortarse antes de llegarte, y el click tiene que
  contestarla entera. Si no entra, cada renglón se acorta y dice «(sigue en el detalle)»; si igual no entra, los tres
  van al detalle. Lo que se aprueba, un riesgo ALTO, que una vuelta anterior declaró otro riesgo, cuántas explicaciones
  anteriores hay y el sello quedan siempre.
  (Sólo podría pasarlas una firma con tu click cuyas dos opciones, solas, no entren; hoy ninguna de un cambio de
  control lo lleva.) Las demás firmas
  mantienen el cuadro de arriba. El renglón `Cambia-control:` explica el cambio y no pide la firma por sí solo. La CI la pide
  cuando el pedido cambia un archivo que el inventario marca con `sign_on_change`, o cuando afloja un control. Un repo que
  la quiera también por el renglón pone la regla `declared_control_change` de su inventario en `block` (T-575). Hasta la
  hora de `control_change_paused_until`, la CI no deja en rojo un pedido por la firma que le falta, pero el arnés no lo
  da por listo ni lo vuelve a encolar si cambia un archivo con esa marca.
- **Un click dado sobre el formato viejo no vale después de actualizar.** Si la pregunta cambió con el mismo código (el
  formato nuevo del arnés, o un texto alterado), la firma no se da, el renglón queda en la lista y la aprobación no se
  gasta: el motivo lo dice y hace falta un click nuevo.
  Lo que hace sale de lo que firmarías si lo abrieras, no de lo que escribió la sesión. La huella del sello incluye eso
  que se mostró: si el plan o el diff cambian después del cuadro, tu click ya no vale y el agente pide el cuadro de nuevo.
- **El código del sello sale del pedido en forma canónica, no del comando tal como se escribió.** El mismo pedido escrito
  de otra forma da el mismo cuadro y tu click le sirve: las opciones en otro orden, los criterios de `--acs` en otro orden
  o repetidos, la historia por ruta relativa o absoluta (si las dos llevan al mismo archivo desde donde lo lee el guion).
  Lo que cambia lo que firmás da otro código: otro valor, otra opción, otro criterio, la forma `--opcion=valor` (el guion
  no la lee igual que `--opcion valor`), o lo que se mostró (el texto de un criterio, el plan, el diff). Un comando que
  no tiene forma canónica (una palabra suelta entre las opciones, por ejemplo) se compara tal como se escribió. Los
  códigos de antes no se migran: al actualizar el arnés, un cuadro que ya habías aprobado se pregunta una vez más.
- **La das en la sesión que firma, o en la coordinadora con la designación confirmada.** Dada en la coordinadora, su proceso
  tiene que seguir vivo. La aprobación es tuya, no una delegación.
- **El mensaje es un «aprobado» claro.** «Aprobado», «apruebo» o «sí, aprobado», sin preguntas, negaciones ni condiciones.
  «No apruebo» o «¿lo aprobaste?» no cuentan.
- **El mensaje lo tipeás vos, en la consola o en la extensión del editor.** No cuenta uno que llega por un programa, por otra
  sesión, por un encargo o por Telegram. En esos casos, usá el click.
- **Ningún gancho ajeno escucha el cuadro.** Si un gancho que no es del arnés lo escucha, el click no vale, y el freno te
  pide escribir «aprobado».

Lo que no acepta el click ni el «aprobado», y se firma en tu terminal:

- la salida de emergencia (`emergency`).

La contraseña que pide reinstalar el freno de producción no es una aprobación: la escribís vos, con `sudo`.

La terminal también es la salida cuando el freno no puede decidir:

- en Codex;
- en Windows, por la consola PowerShell o con una forma de consola que no es la medida;
- con el comando escondido detrás de otro (`cd … && <firma>`);
- con la herramienta lanzada por otra herramienta o por su consola;
- en una sesión sin pantalla (`-p`);

### En Codex

En Codex todo se firma en la terminal, y es una decisión, no algo que falta. Es la única excepción a que nadie firme por la terminal: la persona
da la firma con el mismo comando desde una sesión de Claude Code, o en su terminal si no tiene otra. Su cuadro (`request_user_input`) no sirve de
firma con la forma normal de abrir Codex: la terminal usa un servidor compartido, y otro programa conectado a ese servidor
contesta el cuadro con un resultado idéntico al de un click. El comando `codex queue`, además, mete un mensaje que para el
gancho se ve igual que uno tipeado. Medido en Codex 0.162.1.

Tampoco vale una respuesta escrita leída de la conversación de Codex. Medición del 2026-11-11, Codex 0.162.1:
**distingue: no**. Un mensaje tipeado por la persona en la terminal de Codex, uno metido con `codex queue`, uno mandado
por otro programa conectado a un servidor de Codex y uno tipeado por un programa en una pseudo-terminal dejan en la
conversación guardada los mismos renglones; cambian sólo los ids, las horas, el orden y el texto. Lo que manda otro
programa por el servidor queda marcado como escrito por el usuario. El gancho de prompt sí ve una diferencia: la
cadena de procesos que sube hasta la aplicación de terminal, y sus variables de terminal. Pero un programa la reproduce
idéntica abriendo Codex en una ventana de terminal con el mensaje ya escrito. Y la respuesta del cuadro dice qué se
contestó, no quién. Por eso, en Codex, la constancia de la persona es la firma en la terminal. Los renglones medidos,
sin datos reales, y el veredicto están en `scripts/tests/fixtures/codex-typed/`.

**Lo que vale en Codex.** Una constancia de la persona que pide una sesión de Codex (por ejemplo, la respuesta a una
pregunta que bloquea una historia) se da en su propia terminal, fuera de Codex, con el comando entero que muestra la
sesión: `harness.js sign acknowledge --session <sesión> --seal "<sello>" --text "<texto>"`. La terminal muestra la
sesión, el sello y el texto, y pregunta «¿Firmás? (s/n)»; en Windows, la ventana de las tres palabras al azar. Con «s»
anota un renglón en el registro de aprobaciones (`plataforma: codex`, `via: terminal`, no en el registro común de
firmas) y deja una marca aparte en `terminal-acknowledgments/` de la carpeta de estado; las dos tienen que coincidir, el
texto tiene que ser la pregunta que muestra la sesión, y
los frenos de escritura cuidan las dos carpetas. Vale 30 minutos, una sola vez y sólo para la sesión que nombra: no pasa
por la coordinadora. No firma si la lanzó la herramienta del agente o Codex (en Windows eso no se mira: cuida la
ventana). La aceptan sólo los controles que la piden con `plataformas` que incluye Codex, como la aprobación de la
intención de una historia; las firmas de hoy siguen como están. En Codex el click y la respuesta escrita no valen.

### En Windows

En Windows firmás con un click en el cuadro de opciones o con un «aprobado» escrito, si el agente corre la firma por su
consola Bash. El freno niega el comando la primera vez y le da al agente el cuadro para mostrarte; con tu click, el agente
repite el mismo comando, tal cual: con otra cita u otro motivo es otro pedido, y te pide otro click.

**El cuadro sale sin el renglón rojo de antes.** Cuando el agente corre el comando de una firma tuya sin tu click, el
freno no lo niega: lo cambia por `owner-decisions.js show -- <ese comando>`, que le pregunta al freno qué cuadro daría,
sin correr el comando, sin anotar nada y sin dejar un permiso. El agente recibe el cuadro, te lo muestra y, con tu
click, corre una vez el comando que `show` le dio, que el freno revisa entero. Sin tu click, ese comando vuelve a dar
el cuadro, nunca un permiso. No depende del modelo: el agente no tiene que acordarse de nada. El freno sólo lo cambia
con una versión de Claude Code que mantiene el comando cambiado aunque otros ganchos miren el mismo, por la consola Bash, con el comando de la firma solo (sin `&&`, `;`, tuberías ni
variables) y cuando es lo único que lo niega. Con cualquier otra cosa niega como siempre, con el mismo cuadro. El agente
también puede pedirlo antes, con `show -- <el comando, sin node ni la ruta del guion>` (por ejemplo
`show -- adhoc set '{…}'`). Si la máquina está tan cargada que el freno no termina de mirar, `show` lo dice, sale 2 y el
agente repite el comando: nunca contesta que el cuadro no hace falta.

**Si tu click no se pudo comprobar, el cuadro sale otra vez, no la terminal.** Una vez ofrecida, la terminal se sigue
usando aunque el click ande, así que el freno no la ofrece en ese caso. El agente te muestra el mismo cuadro y te dice
que un click alcanza, hasta tres veces. Si al tercero tampoco se pudo comprobar, la ejecución espera: no se firma por la
terminal ni la firma pasa a la coordinadora. Es una falla del arnés en tu máquina, no tuya: queda anotada una sola vez
en el registro que sube al buzón del equipo, con su causa (el click no se pudo leer, no valió, o no quedó anotado).
Mientras tanto podés seguir con otra historia u otra ejecución, revisar o escribir. Pasadas 12 horas, el mismo comando
vuelve a dar el cuadro.

La terminal (`--terminal`, que abre una ventana nueva donde escribís tres palabras al azar) queda como último recurso
donde no hay click que comprobar: la consola PowerShell, una máquina sin Git Bash, los procesos que no se pueden leer, o
la herramienta que no aparece. En esos casos el freno le dice primero al agente lo que lo evita (repetir por la consola
Bash, instalar Git para Windows, repetir con la máquina menos cargada), y anota la causa en el mismo registro.
Para un arreglo rápido, el comando de la terminal es `marker.js adhoc set --reason "<motivo>" [--max-files N] --data sin-cambio
--file <ruta> [--file <ruta> …] --terminal --for-session <id>`, sin JSON.

Un arreglo rápido con archivos de varios repos (`<Nombre>/<ruta>` de un hermano declarado en `repo_group` en los dos
sentidos, en la rama principal del remoto) es `adhoc-lane` como uno de un solo repo: se firma por las mismas vías y se
delega igual. Los hermanos salen del grupo declarado, sin preguntarte; un repo que no está en el grupo no entra en la
lista por ninguna vía. Si otra sesión está viva en el checkout de un hermano, no se abre. Las pruebas van por repo
(`adhoc test --repo <Nombre>`).

Esto no firma en Windows:

- **La ventana de permiso.** Su pedido queda escrito antes de que contestes, y en Windows un programa puede declarar
  cualquier padre al crear un proceso (técnica conocida, no medida acá): mientras la ventana está abierta, un programa del
  agente podría imitar la consola y firmar sin tu «Sí». Con el click, el pedido se escribe después de que aprobaste ese
  comando exacto, y imitar la consola no le da nada nuevo.
- **La consola PowerShell.** Su línea no dice qué comando corre, así que no se puede comparar con lo que aprobaste. El
  freno lo niega antes de usar tu aprobación, y le dice al agente que repita el mismo comando por la consola Bash; la
  terminal, sólo como último recurso.
- **La delegación y «hecho y avisado».** Nada se firma sin una acción tuya.
- **Un escape que ningún guion comprueba.** Va en tu terminal. El escape de una variable, o el de `marker.js` que mira
  sólo el freno (cerrar la ejecución, apagar el modo autónomo), no deja un pedido que un guion pueda comprobar. Un
  escape que comprueba su guion (`set-check --force-manual`, `check-count --trust-ran`, `sign-file`) sí se firma con tu
  click o tu «aprobado»: corrido solo y en su forma exacta, es una firma de guion.
- **Un guion de consola corrido con bash** (`bash …/run-base-controls.sh approve`). Entre la consola de la herramienta y
  el bash del guion queda un proceso que termina apenas lo lanza, y la cadena de procesos con que se comprueba tu click
  se corta ahí. Por la pestaña no firma; en tu terminal, con `--terminal`, sí.

**El cambio de controles se firma con tu click, por su entrada de node.** En Windows la firma de un cambio de controles
se pide con `node <arnés instalado>/scripts/ci/run-base-controls-window.js approve …`, con
los mismos argumentos que el guion de bash: es el mismo programa, lanzado directo por la consola Bash de Git, así que la
cadena de procesos llega entera y tu click en el cuadro (o tu «aprobado») la firma como cualquier firma de `marker.js`.
`run-base-controls.sh pending` ya da ese comando en Windows. Si el agente la pide con el guion de bash, el freno la
niega sin usar tu aprobación y le da el comando de node. Vale sólo la entrada del arnés instalado: la de una copia de
trabajo se niega, como el guion de una copia. En Mac y Linux la firma sigue con el guion de bash, y la entrada de node
no firma desde una pestaña; en tu terminal pide «apruebo», igual que el guion de bash.

Una consola de fondo viva no frena la firma, tampoco una PowerShell: no hace falta cerrar nada antes de pedir el cuadro.

**El freno ofrece sólo lo que anda en tu consola.** En Windows la firma por cuadro o por «aprobado» anda sólo desde la
consola Bash de Git. Si el agente pidió la firma desde la consola PowerShell, el freno no le ofrece la ventana, el cuadro
ni el «aprobado»: le dice que la corra por la consola Bash de Git (si está; si no, que instales Git para Windows), y la
forma de la terminal va después, como último recurso. Un escape que
ningún guion comprueba va sólo por la terminal, también desde Bash de Git; el cambio de controles pedido con el guion de
bash se niega con su comando de node, que sí firma desde Bash de Git. La lista de firmas guarda con qué consola se pidió cada
una, y `owner-next` le da a la coordinadora la terminal en lugar del cuadro cuando el cuadro no firmaría; lo mismo con una
firma que no se da desde la pestaña de otra sesión. Los salteos con constancia (el de la revisión a fondo y el de «pruebas
primero») y cerrar una ejecución con un control en rojo son la excepción: la coordinadora muestra su cuadro, y con tu
click la sesión que lo pidió repite el comando.

**Un solo comando para las tres consolas.** La forma de la terminal es `node "<carpeta personal>/.claude/agent-skills/skills/tycon-pipeline/scripts/marker.js" …`,
con comillas dobles, sin `~`, sin `cd` ni `&&`, y con `--terminal --for-session <sesión>` al final: se pega igual en
Windows PowerShell 5.1, PowerShell 7 y cmd (y en bash). El arreglo rápido lleva además `--repo "<carpeta>"`, así tu terminal
puede estar en cualquier carpeta. Una ruta o una carpeta personal con `$`, `"`, una comilla invertida, `%` o un salto de
línea no se cita igual en las cuatro: ahí el freno no da la forma de la terminal y dice por qué.

Los límites de esto:

- La forma de la consola se midió en una sola máquina (extensión de VS Code 2.1.289, Git Bash). Con otra versión u otra
  forma, se niega: es seguro, pero puede frenarte. En ese caso, usá `--terminal`.
- Git para Windows hace falta para firmar con un click, porque sin él la herramienta no tiene consola Bash, y para que
  corran los controles que son guiones de bash, entre ellos el freno de seguridad. Qué pasa con esos controles sin Git no
  se midió en una máquina sin Git: por eso se pide. El diagnóstico (`/tycon-harness`) avisa si falta, y no impide instalar.
  Mientras no está, como último recurso queda `--terminal`, en la ventana nueva.
- No está medido un usuario con espacios en la ruta, ni una carpeta temporal fuera de la casa de la cuenta: si la forma no
  coincide, se niega.
- Git Bash le cambia a un programa los argumentos que parecen rutas. Si uno llega distinto de lo que aprobaste, se
  niega. Tu aprobación vuelve una vez, como en cualquier firma que no salió (más abajo); si el comando repetido se niega
  igual, queda gastada y hay que pedirla de nuevo.
- El gancho que anota tu aprobación se midió en una sesión sin pantalla (`claude -p`), no en una con pantalla.
- Un motivo con acentos todavía no se probó de punta a punta.
- Con tu click, quién corre el comando se mira dos veces: al anotar el click y cuando el freno recibe el comando. Al
  anotar el click no se leen los procesos: alcanzan las marcas que Claude Code deja a sus ganchos. Leer los
  procesos tardaba segundos en Windows, y cada versión nueva de Claude Code que cambiaba cómo los lanza hacía perder
  clicks. Si una versión deja de pasar esas marcas, se vuelven a leer los procesos y queda anotado en el registro de
  fallas. El guion de la firma no lo vuelve a mirar: usa el pedido que dejó el freno, que vale para ese comando exacto,
  esa sesión y una sola vez, sin vencimiento. Con un «aprobado» escrito, el guion sigue mirando su consola. En Windows
  el freno lee sólo los procesos cercanos (los padres y sus hijos): la lista entera tardaba 25 segundos en una máquina
  de 4 procesadores y tu click se perdía. Si igual no se pueden leer a tiempo, el agente te lo dice y repite el comando.
- Los comandos de un agente de fondo en tu pestaña no vencen el pedido que el freno dejó con tu click o tu «aprobado»
  escrito mientras está recién escrito (un minuto; el guion de la firma lo usa en segundos). Pasado ese minuto lo
  vencen, como cualquier comando: así un agente no firma más tarde con un pedido que quedó sin usar. Un pedido que no
  aprobaste lo vence cualquier comando, también el de un agente.
- Si tu click o tu «aprobado» no llegó a firmar nada, vuelve a valer una vez. Pasa cuando otro freno niega el comando
  después de tu aprobación, o cuando el guion de la firma corre y no firma: el pedido que dejó el freno vence con el
  comando siguiente, y con él vuelve tu aprobación. Tu click vuelve sólo para la pregunta que contestaste; tu «aprobado»
  escrito, para lo que el agente te mostró justo antes de escribirlo. Cuando el agente repite el comando, pasa sin
  preguntarte de nuevo. Si esa vez tampoco firma, queda gastada y hace falta otra. No vale para lo que el freno
  aprueba sin un guion de firma: ahí no queda pedido, y esa aprobación no vuelve.
- No está medido si, donde se firma con un click, la herramienta muestra además su propia ventana de permiso. Si la
  muestra y ahí decís que no, el arnés no se entera: tu aprobación vuelve igual, y cuando el agente repite el comando
  la ventana de la herramienta te pregunta otra vez.
- El freno comprueba tu click sólo en la casa de la cuenta, a propósito: una carpeta que pone el ambiente no confirma
  nada. Una sesión con una casa de prueba (`USERPROFILE` o `HOME` cambiados) guarda su conversación en esa casa, y ahí
  el click no vale: para probar una firma con un click en un laboratorio, abrí la sesión con la casa de la cuenta. Lo
  mismo con `CLAUDE_CONFIG_DIR`, también si la usás todos los días: con esa variable ninguna firma sale con un click, y
  hay que abrir la sesión sin ella. En los dos casos la negativa dice la causa y dónde está la conversación. Pasa igual
  en Mac y en Linux.

### En Linux

En Linux el click va por el mismo camino que en la Mac, pero no se probó en una máquina real con una sesión de VS Code. Si
la forma no coincide, se niega y queda `--terminal`.

## Las firmas

La columna «¿Desde otra sesión?» dice si el comando se puede correr desde la pestaña de otra sesión (medido el
2026-10-26). Un escape se firma en la pestaña de la propia sesión (con la ventana, o con tu click o tu «aprobado» dado ahí
o en la coordinadora); en Windows, sólo en tu terminal. Los
escapes que pide su guion en su forma exacta, como las firmas de guion (`escape:force-manual`, `escape:trust-ran` y los
de `sign-file`), se firman igual que ellas, también en Windows con tu click o tu «aprobado»; desde otra sesión van con
`--for-session <D>`. Con un tubo atrás (`2>&1 | tail`) o una envoltura dejan de estar en su forma: el freno los niega
sin gastar tu aprobación, y se corren otra vez solos.

La columna «Firmarla en la terminal» es la otra salida, para quien la prefiera o donde hace falta (ver «Aprobar sin
terminal»). En Windows la terminal no se lee: cada uno de esos comandos abre una ventana nueva con el mismo comando, y ahí
firmás escribiendo tres palabras al azar. La ventana vence a los 5 minutos sin firmar nada.

Traer main a un pedido con un cambio de control ya firmado no pide otra firma. Si cada archivo de control es lo que firmó
el dueño, tal cual o con lo de main fusionado sin conflictos, el control de la base acepta la constancia que ya está y
`pending` dice que no hace falta firmar. Un conflicto resuelto a mano, o cualquier cambio propio después de la firma,
vuelve a pedir la firma del dueño.

<!-- generado: firmas -->
| Firma | Qué aprueba | Comando que la pide | ¿Desde otra sesión? | Firmarla en la terminal |
| --- | --- | --- | --- | --- |
| `plan-approval` | aprobar el plan de una story | `marker.js complete-step approve-plan --approved` | sí | `marker.js complete-step approve-plan --terminal` |
| `extra-round` | pedir una vuelta más de revisores | `pipeline.js smart-reloop --extra-round` | sí | `pipeline.js smart-reloop --extra-round --terminal` |
| `refresh-after-main` | refirmar los controles tras traer main, sin cambio propio | `run-base-controls.sh approve` | sí | `run-base-controls.sh approve --terminal` |
| `control-change` | aprobar un cambio de los controles del repo | `run-base-controls.sh approve` | sí | `run-base-controls.sh approve --terminal` |
| `critical-waiver` | eximir un hallazgo crítico de los revisores | `marker.js waive-critical` | sí | `marker.js waive-critical --terminal` |
| `runtime-waiver` | aceptar un criterio imposible de probar en vivo | `marker.js runtime-waiver` | sí | `marker.js runtime-waiver <historia> --terminal` |
| `compare-waiver` | eximir de la comparación con main a un comando que la historia modifica | `marker.js compare-waiver --story <S> --command <candidato> --reason <R>` | sí | `marker.js compare-waiver --story <S> --command <candidato> --reason <R> --terminal` |
| `manual-test` | marcar un criterio como probado a mano | `marker.js mark-tested --acs` | sí | `marker.js mark-tested --acs --terminal` |
| `lost-run` | dar por perdida una ejecución y cerrarla | `marker.js clear-session --lost (o restore)` | sí | `marker.js clear-session --lost --terminal (o restore --terminal)` |
| `lost-run:particion` | cerrar una ejecución perdida que la partición de su historia en tandas dejó sin objeto | `marker.js clear-session <S> --lost --partition` | sí | `marker.js clear-session <S> --lost --partition --terminal` |
| `adversarial-skip` | saltear el pase adversarial con constancia | `marker.js sign-adversarial-skip --story <S> --reason <R>` | no, en la pestaña de esa sesión | `marker.js sign-adversarial-skip --story <S> --reason <R> --terminal` |
| `atdd-skip` | saltear «pruebas primero» en una ejecución, con constancia | `marker.js sign-atdd-skip --story <S> --reason <R>` | no, en la pestaña de esa sesión | `marker.js sign-atdd-skip --story <S> --reason <R> --terminal` |
| `review-skip` | contestar «skip» a la pregunta del pase del código | `marker.js review-answer --kind code --choice skip` | sí | `marker.js review-answer --kind code --choice skip --terminal` |
| `adhoc-lane` | abrir el arreglo rápido de una sesión, sin historia | `marker.js adhoc set '<json>'` | sí | `marker.js adhoc set --reason "<motivo>" [--max-files N] --data sin-cambio --file <ruta> --terminal --for-session <id>` |
| `adhoc-lane:sobre-cupo` | abrir un arreglo rápido que pasa el tope de archivos del camino corto, aunque se recomienda una historia | `marker.js adhoc set '<json con maxFiles mayor que el tope, por defecto 8>'` | sí | `marker.js adhoc set --reason "<motivo>" --max-files <N> --data sin-cambio --file <ruta> --terminal --for-session <id>` |
| `adhoc-lane:ci-rojo` | abrir el arreglo de un rojo de CI de un pull request abierto, sin plan ni revisores | `marker.js adhoc set --ci-red <pedido> --check <control> --reason <motivo> --data sin-cambio --file <ruta>` | sí | `marker.js adhoc set --ci-red <pedido> --check <control> --reason "<motivo>" --data sin-cambio --file <ruta> --terminal --for-session <id>` |
| `adhoc-lane:datos` | dejar pasar un arreglo rápido que cambia de dónde sale un dato o quién lo ve, sin historia | `marker.js adhoc allow-data-change --changed <qué cambió> --recommends pasar --why <por qué>` | sí | `marker.js adhoc allow-data-change --changed <qué cambió> --recommends pasar --why <por qué> --terminal --for-session <id>` |
| `adhoc-lane:guardado-ajeno` | dejar pasar una vez un guardado ajeno a un camino corto que espera sus revisores | `marker.js adhoc allow-foreign-save` | sí | `marker.js adhoc allow-foreign-save --terminal --for-session <id>` |
| `autonomy-resume` | volver al modo autónomo una ejecución que el control de cierre detuvo, con las vueltas en cero | `marker.js resume-autonomy` | sí | `marker.js resume-autonomy --terminal --for-session <id>` |
| `save` | abrir el pull request: los pull requests y el push a una rama compartida; el commit de la ejecución, sólo si el perfil pide que lo firme la coordinadora | `marker.js approve-save [--for-session <D>]` | sí | `marker.js approve-save --terminal --for-session <D>` |
| `designation-confirm` | confirmar qué sesión es la coordinadora de esta máquina | `delegated-signing.js confirm-designation` | no, en la pestaña de esa sesión | `delegated-signing.js confirm-designation --terminal` |
| `designation-set` | nombrar a esta sesión coordinadora de la máquina | `marker.js designate-relay` | no, en la pestaña de esa sesión | `marker.js designate-relay --terminal` |
| `designation-withdraw` | retirar a esta sesión de coordinadora de la máquina | `marker.js withdraw-relay` | no, en la pestaña de esa sesión | `marker.js withdraw-relay --terminal` |
| `owner-key` | suspender al instante los controles del arnés en esta máquina (la llave del dueño) | `owner-decisions.js request owner-key -- on --until <AAAA-MM-DD> --repos <repo>` | no, en la pestaña de esa sesión | `owner-key.js on --until <AAAA-MM-DD> --repos <repo> --terminal` |
| `escape:TYCON_NEW_NAMES` | apagar el control de nombres nuevos en lo que se publica | `TYCON_NEW_NAMES=0 <comando>` | no, en la pestaña de esa sesión | `TYCON_NEW_NAMES=0 <comando>` |
| `escape:TYCON_TEST_GATE` | saltear el portón de pruebas del commit | `TYCON_TEST_GATE=1 <comando>` | no, en la pestaña de esa sesión | `TYCON_TEST_GATE=1 <comando>` |
| `escape:DOD_BYPASS` | saltear los controles del commit (queda anotado) | `DOD_BYPASS=1 <comando>` | no, en la pestaña de esa sesión | `DOD_BYPASS=1 <comando>` |
| `escape:TYCON_STATUS_GATE` | cambiar a mano el estado de una story | `TYCON_STATUS_GATE=off <comando>` | no, en la pestaña de esa sesión | `TYCON_STATUS_GATE=off <comando>` |
| `escape:TYCON_PRIVATE_PR_PUBLISH` | publicar un pull request del repo que entra sólo con el sí del dueño | `TYCON_PRIVATE_PR_PUBLISH=1 <comando>` | no, en la pestaña de esa sesión | `TYCON_PRIVATE_PR_PUBLISH=1 <comando>` |
| `escape:TYCON_MUTATION_CHECK` | saltear el chequeo de mutantes de las pruebas | `TYCON_MUTATION_CHECK=off <comando>` | no, en la pestaña de esa sesión | `TYCON_MUTATION_CHECK=off <comando>` |
| `escape:TYCON_STORY_REVIEW` | saltear la revisión de la historia antes del plan | `TYCON_STORY_REVIEW=0 <comando>` | no, en la pestaña de esa sesión | `TYCON_STORY_REVIEW=0 <comando>` |
| `escape:story-skill-bypass` | escribir una story sin la skill de stories | `marker.js sign-file story-skill-bypass <archivo>` | sí | `marker.js sign-file story-skill-bypass <archivo> --terminal --for-session <sesión del agente>` |
| `escape:red-control-test-edit` | editar una prueba vieja de un control que estaba en rojo | `marker.js sign-file red-control-test-edit <archivo>` | sí | `marker.js sign-file red-control-test-edit <archivo> --terminal --for-session <sesión del agente>` |
| `escape:set-autonomous` | cambiar el modo autónomo de una ejecución | `marker.js set-autonomous false [--for-session <D>]` | sí | `marker.js set-autonomous false --terminal` |
| `escape:cerrar-la-ejecucion` | cerrar una ejecución con un control en rojo | `marker.js clear` | no, en la pestaña de esa sesión | `el mismo comando` |
| `escape:cerrar-como-deuda` | cerrar una ejecución dejando lo que falta como deuda, o dejar en esa deuda un control en rojo esperado | `marker.js close-as-debt --reason "<texto>" --debt <DEF-id> [--for-session <D>]` | sí | `marker.js close-as-debt --reason "<texto>" --debt <DEF-id> --terminal, o marker.js expect-red <control> --tests <T1,T2> --terminal` |
| `escape:rojo-esperado-de-la-matriz` | llevar al commit criterios sin evidencia en vivo, hasta una fecha | `marker.js expect-red acmatrix --tests <T1,T2> --until <AAAA-MM-DD> [--for-session <D>]` | sí | `marker.js expect-red acmatrix --tests <T1,T2> --until <AAAA-MM-DD> --terminal` |
| `escape:force-manual` | marcar a mano el estado de un control | `marker.js set-check <control> <estado> --force-manual [--for-session <D>]` | sí | `marker.js set-check <control> <estado> --force-manual --terminal` |
| `escape:trust-ran` | contar los revisores sin la constancia de que corrieron | `pipeline.js check-count --repo <r> --story <s> --trust-ran [--for-session <D>]` | sí | `pipeline.js check-count --repo <r> --story <s> --trust-ran --terminal` |
| `escape:no-mutation` | cerrar «Correr las pruebas» sin el chequeo de mutantes, con motivo | `marker.js complete-step run-tests --no-mutation --reason <motivo>` | no, en la pestaña de esa sesión | `marker.js complete-step run-tests --no-mutation --reason <motivo> --terminal --for-session <sesión>` |
| `escape:ALLOW_DOD_EVIDENCE_WRITE` | escribir a mano la evidencia de la prueba en vivo | `marker.js sign-file ALLOW_DOD_EVIDENCE_WRITE <archivo>` | sí | `marker.js sign-file ALLOW_DOD_EVIDENCE_WRITE <archivo> --terminal --for-session <sesión del agente>` |
| `escape:dod_runtime_exempt` | eximir una story de la prueba en vivo | `marker.js sign-file dod_runtime_exempt <archivo>` | sí | `marker.js sign-file dod_runtime_exempt <archivo> --terminal --for-session <sesión del agente>` |
| `escape:advisors_exempt` | eximir una story de los revisores | `marker.js sign-file advisors_exempt <archivo>` | sí | `marker.js sign-file advisors_exempt <archivo> --terminal --for-session <sesión del agente>` |
| `escape:aflojar-el-repo` | aflojar un control del repo con un renglón de su configuración | `marker.js sign-file aflojar-el-repo <archivo>` | sí | `marker.js sign-file aflojar-el-repo <archivo> --terminal --for-session <sesión del agente>` |
| `escape:no-deep-review` | correr los guiones del pase adversarial con un --env-file, que puede cambiar su decisión | `node --env-file=<archivo> pipeline.js start|deep-review-gate (o marker.js mark-adversarial-skipped)` | no, en la pestaña de esa sesión | `el mismo comando` |
| `escape:cambiar-el-estado` | cambiar a mano el estado de una story | `marker.js sign-file cambiar-el-estado <archivo>` | sí | `marker.js sign-file cambiar-el-estado <archivo> --terminal --for-session <sesión del agente>` |
| `escape:merge-bypass` | mergear salteando la cola y la CI de main, o aflojar las políticas de la rama | `gh pr merge <n> --admin (o un merge, una regla o una política por la API)` | no, en la pestaña de esa sesión | `el mismo comando` |
| `escape:external-pr` | encolar o mergear un pull request de alguien de afuera del equipo | `el comando que encola o mergea el pull request (o la API)` | no, en la pestaña de esa sesión | `el mismo comando` |
| `escape:origin-change` | cambiar a dónde apunta origin | `git remote set-url origin <url>` | no, en la pestaña de esa sesión | `el mismo comando` |
| `escape:global-git-config` | cambiar la configuración global de git | `git config --global <clave> <valor>` | no, en la pestaña de esa sesión | `el mismo comando` |
<!-- fin: firmas -->

## Los grupos de la 8.116

Antes de este catálogo, `approvals.delegated_signing` aceptaba once de estos nombres, y los sigue aceptando;
`compare-waiver` se sumó con la comparación con main (historia 8.167). Cada uno vale por las firmas de su fila. `off` no es un grupo: quiere decir «ninguna». `adversarial-skip` es válido, pero no
delega nada: saltear la revisión a fondo lo firma sólo el dueño.

`escape-phrases` no trae `escape:force-manual` ni `escape:trust-ran`: esas dos se piden con su propio guion, también
para otra sesión, y se delegan sólo nombrándolas. `approvals.owner_only` no acepta grupos: cada firma que el dueño se
reserva va por su id.

`lost-run` no trae `lost-run:particion`, la forma de rutina de cerrar una ejecución que la partición de su historia dejó
sin objeto: un perfil que ya delega `lost-run` no la delega sin pedirla por su id. Al reservar, sí: `lost-run` en
`approvals.owner_only` la vuelve sólo del dueño también.

<!-- generado: grupos -->
| Grupo | Firmas |
| --- | --- |
| `refresh-after-main` | `refresh-after-main` |
| `adversarial-skip` | `adversarial-skip` |
| `critical-waiver` | `critical-waiver` |
| `escape-phrases` | `escape:TYCON_NEW_NAMES`, `escape:TYCON_TEST_GATE`, `escape:DOD_BYPASS`, `escape:TYCON_STATUS_GATE`, `escape:TYCON_MUTATION_CHECK`, `escape:TYCON_STORY_REVIEW`, `escape:story-skill-bypass`, `escape:set-autonomous`, `escape:cerrar-la-ejecucion`, `escape:cerrar-como-deuda`, `escape:rojo-esperado-de-la-matriz`, `escape:ALLOW_DOD_EVIDENCE_WRITE`, `escape:dod_runtime_exempt`, `escape:advisors_exempt`, `escape:no-deep-review`, `escape:cambiar-el-estado` |
| `plan-approval` | `plan-approval` |
| `runtime-waiver` | `runtime-waiver` |
| `compare-waiver` | `compare-waiver` |
| `manual-test` | `manual-test` |
| `extra-round` | `extra-round` |
| `control-change` | `control-change` |
| `lost-run` | `lost-run` |
<!-- fin: grupos -->

## La llave del dev: aflojar un control del repo

Un repo puede aflojar algunos controles con un renglón de su configuración: los frenos de editar código o escribir
historias sin la herramienta (`pipeline.story_gate`, `pipeline.story_skill_gate`), la revisión a fondo para todo el repo
(`deep_review: auto`), las excepciones de las pruebas de navegador y de los revisores (`business_endpoint_excludes`,
`auto_waive`) y los avisos al guardar (`.tycon/atdd-gate` o `.tycon/story-evidence-gate` en `off`).

- **Lo decide el dev.** El asistente escribe ese renglón sólo con la firma `aflojar-el-repo` sobre ese archivo, que el
  dev da con su click, con la herramienta de edición, donde se ve qué queda. No se delega.
- **Por ahora, lo escrito por la consola no pide el click; el pedido lo muestra.**
- **A mano no pide nada.** El dev lo escribe en su editor cuando quiere: es su potestad.
- **El pedido lo dice siempre.** Cada renglón que afloja sale en el resumen del pedido, con quién lo decidió: «lo decidió
  el dev con su click» (o «con su firma», con la vía, donde no hay click) o «escrito fuera del asistente». Si apaga algo que la organización pide siempre (la revisión a fondo con
  `deep_review.default: always`), también lo dice. No frena el pedido.
- **Volver a prender no pide nada.** Sacar el renglón, o sacar algo que el repo sumaba, no pide firma; el pedido lo
  nombra igual.
- **Producción, borrar datos y cambiar quién ve qué no se aflojan con la llave.** Ninguna de esas claves los toca, y una
  prueba lo comprueba.

## Lo que la ventana no ve

El freno niega la ventana si la herramienta la lanzó una consola u otra herramienta, y el comando de firma se firma
entonces en la terminal. El click y el «aprobado» tampoco valen ahí. Hay un caso que no ve: una herramienta que el agente abre dentro de `tmux` y a la que le manda
teclas puede contestar su propia ventana. El servidor de `tmux` no tiene padre, y desde los procesos de la máquina no se
distingue un `tmux` de la persona de uno del agente.

Las constancias de las firmas viven en la carpeta de estado del arnés: el registro común `signatures.jsonl` y los archivos
que deja cada firma (el del arreglo rápido, `adhoc/<sesión>.json`, entre ellos). El portón de edición abre el arreglo
rápido sólo si el archivo trae la hora de su firma y el registro tiene la firma `adhoc-lane` de esa sesión y esa hora. Eso
frena los errores y los atajos: un archivo copiado, escrito suelto o dejado por una versión vieja del arnés no abre. No
frena a un agente que esquive el freno de la carpeta de estado: el agente corre con el mismo usuario que la persona, y
quien escribe el archivo por una vía que el freno no ve escribe también el renglón. La barrera contra eso es el freno de
la carpeta de estado, que niega toda escritura ahí que no sea de los guiones del arnés.

Un click o un «aprobado» los anota un gancho que lanza la herramienta. Al usarlos, el arnés relee la transcripción de la
sesión: tiene que estar el mensaje tipeado por la persona, o el cuadro contestado por ella y no por un gancho. Un agente
que corre el gancho a mano no anota nada. Lo que no cubre: un agente que rompa un freno a propósito para escribir a mano
el registro y la transcripción, porque corre con el mismo usuario que la persona.

Cada firma que da un guion deja un renglón en ese registro, que es el único lugar de donde la leen los frenos:
`gates.log` lleva los pasos, no quién aprobó. Lo escribe `scripts/lib/signature-log.js`. El renglón dice quién firmó y
por qué vía (la ventana, el click, el mensaje, la terminal, la delegación o «hecho y avisado»); si fue delegada, quién
la pidió y sobre qué sesión; también el id y el nivel de la firma en el catálogo, la huella de la máquina, la hora, el
motivo y lo que el guion le suma (la historia, la vuelta, las huellas). Si el registro no se puede escribir, la firma no
cuenta y el comando falla a la vista. Las firmas que una versión anterior dejó en `gates.log` pasan solas a este
registro, una vez, la primera vez que un freno las lee, y valen lo mismo que valían. Los escapes del freno de seguridad
no pasan por ahí: su constancia se escribe al pedir la ventana, antes de que la persona conteste.

## El cuadro del dueño en cada constancia

Lo que deja una aprobación vive en la carpeta de estado de la máquina, y nada de eso viaja en git. Por eso una constancia
que viaja en git y firma una persona lleva en la misma línea el registro del cuadro con que el dueño la aprobó. Lo escribe
el comando de la firma, dentro de la acción que el dueño aprueba. Ningún comando lo agrega después a una línea ya escrita.

**Qué constancias lo llevan.**

- Los cambios de control, en sus cuatro lugares: `.github/control-changes/*.json` y `.tycon/control-changes/*.json` (el
  archivo entero), `.github/control-changes.jsonl` y `.tycon/control-changes.jsonl` (cada línea).
- Las exenciones de una historia, en `.tycon/exemptions.jsonl`.
- La exención en vivo de un criterio, en `.tycon/runtime-waivers.jsonl`.
- Las líneas manuales del `approvals.jsonl` de una ejecución (`.advisors/pipeline-runs/<id>/`, también debajo de una
  subcarpeta). Las automáticas no lo llevan.

La lista vive en una sola biblioteca, `scripts/lib/signed-record-approval.js`, que leen los escritores y la CI.

**Qué campos lleva.** `cuadro: { aprobacion, firma, via, aprobada_en, huella }`:

- `aprobacion`: el id del registro de la aprobación. Con la ventana de permiso, el id de su pedido.
- `firma`: la firma que se aprobó.
- `via`: `click`, `mensaje` (el «aprobado» tipeado), `terminal` o `ventana`.
- `aprobada_en`: la hora de la aprobación, o la del pedido de la ventana.
- `huella`: el sha256 de la línea sin `cuadro`, con las claves ordenadas y sin blancos. En un `.json` de carpeta es la
  del objeto entero, así que reformatear el archivo no la cambia.

Las líneas de una misma acción comparten la aprobación: la exención en vivo y sus líneas manuales de `approvals.jsonl`.

**Qué comprueba la CI.** La regla `constancia-sin-cuadro` del portón (`scripts/ci/tycon-ci-gate.js`) mira cada constancia
nueva del pedido. Corresponde a un cuadro si cumple todo esto:

- trae los cinco campos;
- su firma vale en ese archivo, y su vía es de una persona;
- su huella es la de esa línea: un cuadro copiado a otra línea, o una línea cambiada después, no calza;
- su aprobación no aparece en el historial de la base;
- dentro del pedido, su aprobación se repite sólo con la misma firma y la misma hora.

Una línea que no es JSON no corresponde. Las líneas que ya estaban en la base no se miran. El detalle está en
`guides/ci-gate.md` §«Las constancias nuevas y el cuadro del dueño».

**Los dos modos.** El modo es la constante `MODO` de la biblioteca:

- en `aviso`, el portón lista cada constancia que no corresponde y deja pasar;
- en `freno`, lo que no corresponde frena el pedido. Un valor desconocido cuenta como `freno`.

Está en `freno`: las máquinas que firman ya escriben el cuadro. Volver a `aviso` lo decide el dueño: es un commit que
cambia el valor de `MODO`, con su constancia de cambio de control. Ninguna variable, opción ni archivo lo cambia, y cada
cambio de la biblioteca pide la firma del dueño.

**Las constancias por delegación.** La delegación clásica (`via: delegacion`) y las refirmas viejas tras traer main
(`refresh-after-main`) no son una aprobación del dueño. La refirma ya no se pide: el guion comprueba que es lo que el
dueño firmó más lo que trajo `main`, dice que no hace falta, y la revisión lo acepta con esa constancia. Van sin cuadro, y el comando lo dice al escribirlas. Con la regla en
`freno`, ese pedido no entra: el dueño vuelve a firmar con su cuadro, por su click, su «aprobado», su terminal o la
ventana.

### Lo que no protege

- **Un registro inventado**: quien escriba una constancia con un `cuadro` armado a mano, por un camino que el freno no
  ve, pasa la CI. No hay llave que lo impida. Lo limita el freno de escrituras, que frena los seis caminos conocidos.
- **Lo que el freno deja pasar a propósito, para no frenar de más**: un destino sin ningún nombre legible (`> $D/$F`),
  una copia de carpeta con un origen armado hacia la raíz (`cp -R "$SRC/." .`), y desempaquetar o clonar hacia el repo
  (`unzip`, `git clone`). Con la regla en `freno`, la CI no deja entrar esas líneas sin cuadro.
- **Un guion escrito afuera del repo y corrido en el mismo comando**: un heredoc a `/tmp` que después se ejecuta en esa
  misma línea puede escribir una constancia sin que el freno lo vea. Es un límite aceptado: el freno está contra errores,
  no contra atacantes. En 30 días, de unos 320.000 comandos, 332 escribieron y corrieron un guion así, y ninguno tocó una
  constancia. Si aparece un caso real, se cierra como ya se hace con las historias: la lectura de constancias mira
  también el cuerpo de los guiones escritos y corridos en el mismo comando.
- **Un `approvals.jsonl` que llega por git** (otra rama, un `stash`, un `cherry-pick`): el freno no lo mira; la CI sí.
- **Una línea automática inventada en `approvals.jsonl`**: la CI no la mira, porque las automáticas no llevan cuadro. No
  reemplaza a una manual, que es la que pide la firma de una persona.
- **El código del arnés en la máquina**: un proceso que lo edite hace mentir al freno y a los escritores. La CI no:
  corre con código de afuera del pedido.
- **La ventana de permiso**: el registro dice que hubo un pedido; que la ventana dijo «Sí» se deduce de que el comando
  corrió.
- **Las constancias por delegación.**
- **Lo que ya estaba en la base**.
- **El permiso de administrador de la plataforma**: entra un pedido sin pasar por la CI. Lo registra la plataforma.

## Lo delegado no está protegido

La sesión de la coordinadora es un agente. Si decide aprobar una firma delegada por su cuenta,
el arnés no lo distingue de un ok del dueño. Por eso a la lista de delegadas sólo va lo de bajo riesgo: aprobar planes. La vuelta extra de
revisores no va: pasado el tope, la firma el dueño.

Tocar un freno es sólo del dueño: aprobar un cambio de los controles, los escapes que apagan un freno (salvo los dos de
abajo), eximir pruebas o un crítico, aceptar un criterio imposible de probar y saltear la revisión a fondo.

**Mergear salteando la CI (`merge-bypass`) nunca se delega.** La pide el freno de la sesión (regla GIT-C5) cuando un
comando saltea la cola y la CI de main o afloja las políticas de la rama: `gh pr merge --admin`, un merge o un cambio de
reglas por la API, `--bypass-policy` en Azure DevOps. Es nivel 3: la aprueba la persona en la ventana o, sin ventana,
con un click en el cuadro de opciones o un «aprobado», y vale para ese comando, una vez. En Codex se da en la terminal,
como las demás. Aunque el perfil la nombre en `approvals.delegated_signing`, la coordinadora no la firma: saltear la CI
es aflojar todos los controles juntos. El camino normal sigue siendo encolar el pedido: `gh pr merge <n> --merge`.

**Encolar o mergear un pedido de afuera (`external-pr`) tampoco se delega.** La pide el freno de la sesión (regla GIT-C7)
cuando un comando encola o mergea un pedido de GitHub cuyo autor no está en `pull_requests.team_authors` del perfil del equipo:
el merge del pedido por su comando (con o sin `--auto`), `enqueuePullRequest`, `enablePullRequestAutoMerge` o `mergePullRequest` por la
API, o un merge sobre `pulls/<n>/merge`. Un bot es de afuera salvo que el perfil lo nombre. Sin lista en el perfil, es del equipo la cuenta con la que
el CLI de GitHub está autenticado en la máquina; si no se puede leer, frena. El cuadro dice el autor, el
número, el título y cuántos archivos toca el pedido. Es nivel 3, se aprueba como `merge-bypass` y vale para ese comando,
una vez. Si el freno no puede saber de quién es el pedido (sin red, el número armado por la terminal, el perfil roto),
frena sin pedir firma. Los pedidos del equipo pasan sin pregunta.

**Publicar un pedido del repo que entra sólo con el sí del dueño (`TYCON_PRIVATE_PR_PUBLISH`) tampoco se delega, ni vale con la
suspensión.** El freno de pedidos no deja sacar de borrador, prender el auto-completar, completar ni votar a favor un
pedido de ese repo (el de mantenimiento del perfil, o uno que pide `merge.owner_approval`): apenas pasan sus controles, entra a main.
Lo publica la coordinadora con `TYCON_PRIVATE_PR_PUBLISH=1` pegado al comando, y el freno de la sesión (regla ESC-C1) le pide al
dueño su click para ese comando, una vez: esa firma es el sí del dueño. El resto del freno de pedidos sigue (la
estrategia y la rama). Sin el prefijo, o con otro salteo, el pedido no se publica. Caso que lo motivó (T-1842): un
borrador del repo privado entró a main sin que nadie lo aprobara; el voto se sumó después (T-1865): votarlo a favor
era ese sí, y no lo frenaba nadie.

Publicar y votar van juntos, con un solo click: la coordinadora corre el guion del conector de la plataforma, con el
prefijo y la clave del repo en team-repos.json (`TYCON_PRIVATE_PR_PUBLISH=1 node
<arnés>/integrations/azure-devops/scripts/publish-private-pr.js --repo profile --id <n>`). El guion publica el pedido
y lo vota a favor si la regla de aprobación de su rama pide un voto; en un repo sin esa regla sólo lo publica. El cuadro
dice el repo, el número, el título y el riesgo que escribió la sesión en un renglón `Riesgo:` de la descripción del
pedido, tal cual. Sin ese renglón, o sin poder leer el pedido, no hay cuadro y el freno dice por qué. El click vale para
el último commit del pedido: con un commit nuevo es otro cuadro. Lo que alguien suma después del click entra sin otro
click si la rama no pide un voto; ya es así hoy (T-2703). Un número por comando, nunca una tanda. Los dos comandos de
antes (publicar y votar a mano, cada uno con su click) siguen andando hasta que las máquinas tengan el guion (T-2428).

**Cambiar a dónde apunta `origin` (`origin-change`) tampoco se delega.** La pide el freno de la sesión (regla GIT-C8)
cuando el comando es `git remote set-url origin <url>`, solo y con la dirección a la vista. El cuadro muestra la dirección, y
el click vale para ese comando y esa dirección, una vez. Una sesión de fondo la deja en tu lista: owner-next le da el
cuadro a la coordinadora, y la sesión repite el comando. Otra forma de cambiar `origin` no se firma: el freno de
escrituras por consola la frena y dice cómo escribirla.

**Cerrar una ejecución con un control en rojo (`cerrar-la-ejecucion`) va a tu lista como las demás.** La pide el freno
de la sesión (regla ESC-C3) ante `marker.js clear`, `clear-session` o el paso de la historia a revisión o a terminada,
escrito a la vista. Con una coordinadora viva, o en una sesión de fondo, queda en tu lista: owner-next le da el cuadro a la
coordinadora, y con tu click la sesión repite el comando. En Windows
sigue sólo por tu terminal, como todo escape.

**Cambiar la configuración global de git (`global-git-config`) tampoco se delega.** La pide el freno de la sesión (regla
GIT-C9) cuando el comando es `git config --global <clave> <valor>` (también `--unset`, `--add` o `git config set --global`),
solo y a la vista. El cuadro muestra el cambio, y el click vale para ese comando, una vez. Protege el correo, el nombre, las
llaves y los alias de la persona en todos sus repos. Leer la configuración, o cambiar la de un repo (sin `--global`), no
pide nada; escrita de otra forma (con una variable u otro comando al lado), el freno la frena y dice cómo escribirla.

**Un mensaje de la oficina nunca vale como firma ni como permiso para firmar por delegación.** Lo que el dueño le escribe a
una sesión desde `/office` le llega como el aviso de un gancho, que la herramienta anota como aviso del sistema y no como la
persona: el registro de aprobaciones sólo acepta lo tipeado en la pestaña y el click en el cuadro, y un cuadro abierto sigue
esperando. Un agente de la misma cuenta puede leer el token de la oficina e imitar el mensaje; por eso no firma, ni siquiera
con «aprobado». La sesión lo comprueba con `office-message.js verify <id>` y lo trata sólo como una indicación.

## Aprobar en nombre del dueño

La sesión designada corre la firma desde su pestaña, con `--for-session <sesión>`, y el freno la deja correr sin
ventana sólo si se cumple todo esto:

- el perfil del equipo pone la firma en `approvals.delegated_signing` (un grupo cuenta por cada firma que nombra) y no en
  `approvals.owner_only`: si está en las dos, gana «sólo del dueño»;
- esta máquina está en `approvals.delegated_machines`;
- la sesión que la corre es la designada, y el dueño confirmó la designación (con su click en esa pestaña);
- la sesión destino no es la propia, ni trabaja la misma historia que una ejecución abierta de la sesión designada;

**Las consolas de fondo no quitan la firma por delegación.** La coordinadora firma igual con cualquier consola de fondo
viva: su `owner-wait`, un `pr-wait`, el cuidador de pedidos o cualquier otra.

**La firma que pide la sesión que trabaja, para sí, va sola a la coordinadora.** Si la sesión que implementa corre una
firma que el perfil delega, sin `--for-session`, y la coordinadora la podría firmar por delegación, el freno la niega
sin ventana ni cuadro. A la sesión le dice que espere el aviso de la coordinadora, y en la lista de firmas deja el comando exacto que va a
correr la coordinadora: el mismo, con `--for-session <sesión>` al final y las rutas absolutas, porque ella lo corre
desde su carpeta. El freno pregunta las mismas llaves de arriba, como si ya lo corriera ella. Antes de desviar, gana una
aprobación explícita de la persona (su click o su «aprobado»); lo de rutina en una pestaña sin permisos sigue «hecho y
avisado»; y lo que el guion iba a negar se niega con su texto, sin renglón.

- `owner-next` le da ese comando sólo a la coordinadora, y sólo si el pedido está en la conversación de la sesión que lo
  pidió: con su id, con ese mismo comando y con algo escrito después. Un renglón escrito a mano para otra sesión no la
  hace firmar. A cualquier otra sesión no le da nada.
- La firma sale como siempre, del proceso de la coordinadora y por la delegación; su renglón del registro común lleva
  `routed: true`.
- **El respaldo.** Si la coordinadora no la firma en `approvals.delegation_wait_minutes` (10 por defecto, de 1 a 60, sólo
  del perfil), o deja de estar viva, el renglón se lee como del dueño, con su cuadro de siempre y una nota que dice por
  qué. No depende de que ella lo lea.
- **Lo que no se desvía:** las firmas sólo del dueño o que el perfil no delega; la máquina fuera de
  `approvals.delegated_machines`; sin coordinadora confirmada y viva; la que pide la coordinadora para sí; Windows; y el
  camino corto (`adhoc-lane`), porque abierto por la coordinadora el carril quedaría a su nombre y en su carpeta. Si una
  firma delegable no se desvió, la ventana o el cuadro dicen el motivo («No se desvió a la coordinadora: …»).

Pasar el tope de 8 archivos del camino corto (por defecto) es otra firma, `adhoc-lane:sobre-cupo`: la elige el dueño con
su click en el cuadro, en la pestaña que hace el trabajo o en la de la coordinadora vigente, y queda
anotado. Un «aprobado» escrito no la da, ni la ventana de permiso. La coordinadora la firma por delegación sólo con dos
condiciones a la vez: el perfil la nombra por su nombre en `approvals.delegated_signing` (un grupo no la trae), y cada
repo de la lista es uno de los del arnés que nombra `team-repos.json` (el público, el del perfil, el de operaciones y el de
quienes lo mantienen), reconocido por su `origin`. Con una sola, la firma el dueño. Con las dos, también una lista con
algo de riesgo alto (producción, las firmas, el perfil, la lista de repos del arnés) la abre la coordinadora, como el
camino corto de abajo; nunca sale como trámite. En un producto no cambia nada. Queda anotado quién eligió, y sale en el parte. Cuentan sólo
los archivos de implementación, sin pruebas ni guías: la misma cuenta al firmar y al usar la lista. Su renglón en el registro
es `adhoc-lane:sobre-cupo-signed`, y abre el portón igual que `adhoc-lane-signed`.

Un camino corto que cambia de dónde sale un dato o quién lo puede ver no guarda: el freno de guardar busca en las líneas
del carril las señales del paquete del stack y, con una fuerte, frena. Al abrir, la sesión ya respondió esa pregunta
(`"datos"`), y con «cambian» no abre. Dejarlo pasar es la firma `adhoc-lane:datos` (`marker.js adhoc allow-data-change`),
de nivel 2: la aprueba sólo el click del dueño, en la pestaña que trabaja o en la de la coordinadora confirmada y viva. Un «aprobado» escrito no la da, ni la ventana de permiso, ni la delegación. El cuadro dice qué lo frenó, qué
cambió de verdad y qué recomienda la sesión, con «Sí, aprobar» (dejar pasar) y «No» (la sesión escribe la historia, o
descarta lo del carril si el dueño lo dice). El click cubre esas señales: otra línea con una señal, o la misma editada,
frena de nuevo. Ante la duda, historia.

La maqueta aprobada de un arreglo que toca una pantalla se compara con lo construido por sus textos, no por el dibujo: el
detalle está en `guides/coordination.md`.

El arreglo rápido de otra pestaña (`adhoc-lane`) se declara así desde la sesión designada de la misma máquina, con
`marker.js adhoc set '<json>' --for-session <sesión>`; por esta vía el cupo es de 5 archivos como mucho por defecto (pedir más se niega, y
el freno da el cuadro para que lo apruebe una persona; en los repos del arnés, de 6 a 8 también van por esta vía, arriba), el arreglo nunca toca lo sensible de `scripts/lib/signatures.js` y, antes de abrirlo, al dueño le llega una línea por los canales
de los avisos, como el ok de guardar (sin entrega, no hay arreglo). En los repos del arnés que nombra `team-repos.json`,
no llega: queda un renglón en `adhoc.log` (`ADHOC_NOTICE_LOGGED`) y el parte del día dice cuántos fueron y cuáles; sin el
renglón escrito, no hay arreglo. Una lista con un archivo de un producto, o que no se sabe de qué repo es, avisa como
siempre. La
coordinadora de otra máquina no lo declara: se lo pide a la designada de la máquina destino (`guides/coordination.md`).
No entra en ninguno de los grupos de la 8.116: para delegarla, el perfil la nombra.

**La lista de archivos.** Todo camino rápido nuevo se abre con su lista cerrada de archivos (`"allowedFiles"` en el
JSON; en la terminal, `--file <ruta>` por cada uno): rutas relativas, una por una, sin comodines, sin carpetas y sin
`..`. Sin lista, o con una inválida, `adhoc set` se niega antes de pedir la firma, la pida quien la pida. La ventana
muestra la lista en el comando y el resumen dice cuántos archivos son. Editar fuera de la lista frena. Ampliarla va sin
otra firma cuando la lista nueva contiene entera la firmada, tiene 5 archivos o menos, todos en los repos que ya
nombraba, sin nada sensible ni de riesgo alto, y el resto del arreglo no cambia (motivo, cupo, datos, maqueta); al dueño
le llega un aviso por los canales, y sin aviso entregado sigue la firma. En los repos del arnés, en vez del aviso, el
renglón de `adhoc.log` y el parte del día, como al abrirlo. Si falta una condición, ampliarla es otra firma
del mismo tipo; por delegación, la lista nueva contiene entera la firmada, salvo en los repos del arnés (arriba). Pasan sin nombrarlas la prueba de
un archivo de la lista, la evidencia de `.advisors/` y la memoria de `.engram/`; y lo que no es de ningún repo en la
carpeta temporal, en la de trabajo de una sesión, en la memoria de Claude Code o en la Papelera, y las notas de Documentos
(texto, parches, tablas, PDF e imágenes). El resto de la carpeta personal (la configuración, las claves, el estado del arnés,
un guion o un archivo de instrucciones para un agente en Documentos) frena si el camino se abrió por delegación.

Lo que no se delega (ni lo abre «hecho y avisado» una pestaña sin permisos), y entonces lo abre una persona:

- un motivo con un salto de línea (eso se niega siempre: la ventana muestra un renglón);
- un segundo camino rápido delegado sobre el mismo repo: hay uno por repo;
- un camino rápido que toca una ruta de riesgo alto.

El límite de la consola: el portón de edición ve las herramientas de edición y lo que lee de la consola; lo que no ve
(un archivo movido o generado por un programa, o escrito por un guion) lo frena el freno de guardar, que compara todo lo
que cambió contra la lista y nombra lo que sobra: un commit con un archivo fuera de la lista no pasa, en el repo del
carril y también en uno que el carril no mide. Un carril delegado, además, no guarda nada de lo sensible.

**Apilar sobre otro pedido.** Traer a la rama del carril otra rama del mismo repo que tiene su pedido abierto (un arreglo
que depende de otro que todavía no entró a main) es integración, no trabajo propio: lo que esa rama trajo y quedó igual
a su punta no cuenta contra la lista ni contra el tope; lo que se cambió encima, sí. Vale con el merge en curso o ya
commiteado, y sólo con la punta exacta del pedido, que se le pregunta a la plataforma del repo: si el pedido siguió
(tiene otra punta) o la plataforma no contesta, sus archivos cuentan como propios, como antes.

**El plan de una parte.** Cuando la ejecución anota su tanda con `marker.js set-batch` y la parte vale (declara `files:`
o, sin él, la historia le ata archivos; sus archivos están en la historia y no pisa el código de otra parte abierta), la
marca de delicada del plan se mide por la parte más lo que el cambio toca, con coordinadora y sin ella. Es lo único que
afloja: una parte que no es delicada la aprueba la revisión automática, en vez del dueño (medido el 31/10: 82 de 115
partes recientes dejan de ser delicadas). Ese
plan queda atado a la lista de la parte, la que quedó al aprobar: editar código fuera de ella frena, y al cerrar se
mide el diff entero, en cada repositorio que cambió la historia; si en alguno sale delicado,
«Aprobar el plan» vuelve al dueño y el código queda en la rama. El mensaje dice de qué repositorio y de qué rama viene.
Lo que trajo una unión con `main` o con `dev`, aunque esté sin guardar, no cuenta como del cambio. Si la revisión
aprobó el plan antes de anotar la tanda, anotarla con el plan igual no lo reabre cuando la parte declara `files:`: el
plan queda atado a esa lista, la que la historia declaraba al anotarla (después no se amplía); sin `files:` declarado,
o con el plan cambiado, «Aprobar el plan» vuelve a pendiente. La revisión
a fondo, su modelo y la revisión de la historia siguen por la historia entera. Una historia cuyas partes no
declaran `files:` ni le atan ningún archivo a la tanda se sigue midiendo entera: la ganancia llega cuando las historias
dicen de qué parte es cada archivo (`story-format.md` §1.1, «La parte que vale»).

**Las pruebas y la rama del camino rápido.** Dos reglas más, para todo camino rápido con su lista:

- Si cambiaste código, no guarda sin una ejecución de pruebas en verde sobre lo que guardás. La corrés vos con
  `marker.js adhoc test -- <el comando de las pruebas>`, que anota el resultado y la huella de lo probado. Si cambiás
  código después, esa ejecución se vence y hay que repetirla. Si sólo tocaste guías o datos, no la pide. En el repo del
  arnés el comando es `node scripts/tools/test-changed.js --lane`, las pruebas de lo tocado: la ejecución amplia la hace la
  CI del pedido.
- Si pasaste el tope de archivos con tu click, el código no se guarda en la rama principal del repo (la que el remoto
  tiene por defecto; si no se puede leer, `main` y `master`): creá vos una rama con `git switch -c <nombre>` y guardá
  ahí, con las pruebas en verde. Dentro del tope, esta regla no mira la rama.

Quién cambia los topes del camino corto: cada organización, en el perfil del equipo (`short_path.coordinator_max_files`,
de 1 a 6, y `short_path.max_files`, de 1 a 12; por defecto, 5 y 8), desde la sección «Los topes del camino corto» del sitio
o con un pedido al repo del perfil. Ese cambio no pide firma, pero nunca se aplica solo: lo aprueba una persona que no sea
quien lo propone. Ni la máquina ni una variable los cambian. Subir el máximo (el 6 o el 12) es un cambio de control
(`control-change`), sólo del dueño.

Si falta algo, sale la ventana en la pestaña de la designada; si esa pestaña no pide permisos, el dueño lo aprueba ahí
con un click o un «aprobado» (ver «Aprobar sin terminal»). El guion firma con `via: delegacion`. Un escape es siempre
de la sesión que lo corre, así que nunca se delega. Refirmar los controles tras traer `main` no se firma: si el
clasificador comprueba que es eso, el guion lo hace solo; si no, es un cambio de control, que es sólo del dueño.

Guardar se autoriza en la ventana de permiso, no con una firma: autorización siempre, firma nunca, y donde tiene
consecuencias: la persona aprueba el pull request, no cada commit. El commit y el empuje de la rama de trabajo los hace el
agente sin preguntar; se deshacen, y lo que no se deshace ya tiene su firma de control. La firma `save` y
`marker.js approve-save` siguen en el catálogo, y el freno las pide sólo si el perfil del equipo dice
`approvals.local_commit: coordinator`: entonces el commit de una ejecución no guarda sin ese ok vigente, que la
coordinadora da por delegación con los controles de siempre (ejecución limpia, nada sensible, aviso entregado). Si el
perfil no dice con certeza quién firma el commit, la ventana pregunta.

Saltear «pruebas primero» en una ejecución (`atdd-skip`) lo firma el dueño, como saltear la revisión a fondo: el agente
lo pide con `complete-step implement --no-atdd` o `set-flag atddBypass`, el pedido anota la muestra, y el dueño firma
`marker.js sign-atdd-skip --story <S> --reason <R>` en la ventana o con un click en el cuadro. Vale para la ejecución entera y se
pide sólo cuando el freno frena.

El control del commit corre además el freno de publicación sobre lo que agrega ese commit: lo que el empuje frenaría (un
secreto, un nombre de la lista) frena el commit, y no queda historia que reescribir. La ventana ya preguntó, así que ese
sí se pierde. Sin poder mirar, el commit sigue con un aviso, y el empuje vuelve a mirar. El mensaje, el autor, los commits
anteriores y otro remoto público que no sea `origin` los sigue mirando sólo el empuje. Sin la lista, en la CI o en una
máquina de afuera, no mira.

El gancho del comando lo hace cumplir, no la memoria del agente. En una ejecución o en un camino rápido (el carril
firmado de `marker.js adhoc set`, sin vencer), el commit y el empuje de la rama de trabajo pasan sin pregunta (con sus
frenos) y quedan en `gates.log`. Antes de todo pull request que se crea o se mergea, y de todo empuje a una rama
compartida (`main`, `master`, `dev`, `release/*`, o una rama que no se sabe), el gancho le pregunta a la persona en la
ventana de permiso de siempre, con la evidencia de la ejecución; con el sí, sale. En una ejecución, antes de preguntar
frena si el paso «Preparar el pull request» no cerró o si el código cambió desde su foto. La tanda ágil es la excepción
(T-1871): con la ejecución vieja de la historia sin «Preparar» y sin nada en rojo (ni pruebas sin turno, ni la revisión a fondo sin
cerrar, ni una decisión pendiente), y un camino corto firmado, lo que sale lo juzga el camino corto, sin cerrar la
ejecución. Con un control en rojo frena como siempre, y cerrarla sigue siendo tu firma. Lo lee también escondido en `bash -c`, con `-C` o desde una variable. Los comandos de pedido son los que
declaran los conectores de plataforma en `changeRequestCommands` de su `integration.json`, y además los de
`rawCommands` que dicen `pr` y terminan en `create`, `new` o `merge`; si alguna integración no se puede leer, un
comando que dice `pr` es una duda.

El borrador es la excepción, para que el equipo vea el código y la CI corra mientras la ejecución espera «Probar en
vivo»:

- **Abrirlo antes de «Preparar» pregunta y no frena.** Es la misma pregunta de un pedido, con su forma y su repo. Un
  borrador no se puede mergear, así que abrirlo no saca nada que no se haya preparado. Después de «Preparar», un
  borrador se juzga como cualquier pedido: la foto y la pregunta.
- **La pregunta vale lo que vale la ventana.** En una pestaña que no pide permisos, el borrador sale sin preguntar y
  el gancho lo dice en pantalla. En Codex, la pregunta sale como negativa.
- **Por eso el borrador se lee estricto.** Es borrador sólo lo que su conector declara (`draftOptions`), escrito
  claro: la opción sola o con un «sí» (`true`, `yes`, `1`, sin importar mayúsculas), como última aparición, sin que
  pueda ser el valor de la opción de antes y sin una variable después que la pueda pisar. Escribí la opción del
  borrador primero o después de un valor. Lo demás no es borrador y frena como cualquier pedido antes de «Preparar»:
  sin la opción, con un «no», una variable, un valor que no se entiende o una opción que no es del conector.
- **Pasarlo a listo es un pedido.** Los comandos que lo hacen los declara el conector (`readyCommands`). Antes de
  «Preparar» frenan con el mismo texto que crear un pedido; después, se juzgan como crearlo: la foto del árbol local y
  la pregunta. En el camino rápido, preguntan. La lectura va al revés: cualquier aparición que pueda marcarlo listo
  cuenta como listo (un «no», una variable, un valor que no se entiende, una opción acortada), aunque otra la pise.
  Volverlo a borrador, o cambiar el pedido sin tocar el borrador, no guarda.
- **GitLab queda como antes.** Su conector no declara borrador: ahí un borrador frena antes de «Preparar», como
  cualquier pedido, porque el freno no ve cómo pasa a listo (sacándole «Draft:» al título o con la acción rápida en
  un comentario).

Una frase en el chat o
un mensaje de otra sesión no saltean la ventana. En una pestaña que no pide permisos (la ventana se aprobaría sola), el
gancho abre el pull request sin preguntar y lo dice en pantalla, con la misma evidencia. Cerrar la ejecución ya no pide nada. Lo delicado (frenos, firmas,
controles, producción) que esté marcado con `sign_on_change` lo cubre la firma de control del pedido, que es del dueño.

### Lo de rutina en una pestaña sin permisos: hecho y avisado

En una pestaña que no pide permisos la ventana se aprobaría sola. Ahí, las tres firmas de nivel 1 se hacen sin firma
y quedan en el registro de firmas con la vía `notified` («hecho y avisado»): el ok de guardar, el plan y abrir un
arreglo rápido. Pasan por los mismos controles que la delegación de la coordinadora:

- el ok de guardar, sólo con la historia limpia y sin nada sensible;
- el plan, con la revisión automática aprobada; uno delicado, nunca: lo aprueba el dueño con su click o su «aprobado»;
- la maqueta (`approve-mockup`), igual que el plan, y nunca la de la propia sesión: la revisión que lanzó la sesión que
  implementa no cuenta para una pantalla, así que en su pestaña sin permisos la maqueta pide el click;
- el arreglo rápido, con el cupo delegado y sin tocar lo sensible.

La regla vale para toda firma que sale sin persona, por «hecho y avisado» o por la delegación: pasa por el control
previo de su guion, y una firma cuyo guion no trae ese control no sale por esas vías (pide el click). Lo que el perfil
puede delegar y no tenía control propio (eximir de la comparación con main, cerrar
una ejecución que la partición de su historia dejó sin objeto) sale sólo con una historia de rutina. Un evento de la
herramienta que no dice el modo de la pestaña cuenta como una pestaña sin permisos.

A la persona le llega el aviso por los canales de la sesión. Subir el tope de un arreglo rápido que ya existe sigue
siendo una firma. Todo lo de nivel 2 y 3 también: eximir un crítico, saltear la revisión a fondo, un criterio que no se prueba en
vivo, cambiar un estado a mano, cerrar una ejecución perdida o como deuda, y cualquier cambio de control. Sin aprobación,
eso se niega en la pestaña sin permisos, y la negativa dice cómo aprobarlo con un click o un «aprobado» (lo que no los
acepta, en la terminal). Si la persona aprobó, la firma es suya y queda con esa vía, también en lo de rutina.

En una sesión de fondo no hay «hecho y avisado»: nadie ve el aviso en la pestaña, así que todo pide la aprobación.

Dos arreglos de la misma tanda:

- **El ok de guardar y lo preparado:** el chequeo previo del ok mira lo preparado cuando hay algo preparado, así un
  cambio que entra en dos commits se firma sin sacar del disco el resto. Las salidas y capturas de una prueba en vivo
  que su registro nombra con la misma huella cuentan como evidencia; una suelta, no.
- **`adhoc set`:** un motivo de más de 200 caracteres y un tope menor que los archivos ya tocados se niegan antes de
  abrir la ventana o pedir la firma.

La pregunta nombra la forma (`git push`, `… pr create`…) y el repo, nunca el comando, que puede traer una credencial;
tampoco la rama escrita en el comando; en un camino rápido, también su motivo. Un camino rápido es del repo de los
archivos que anotó (si todavía no anotó ninguno, de cualquiera); un pedido pregunta siempre. Dentro de una ejecución o de
un camino rápido, lo que el gancho no puede leer con certeza pregunta igual,
guarde o no: «no pude leer este comando». Entran el comando entero en una variable, un shell que lee de un tubo, `<<<`
o un heredoc, una función o un alias que no está en la copia del shell de la sesión, un programa que no se encuentra y
dice `commit`, `push` o `pr`, un subcomando de git que no es de git (un alias que no se resuelve en cuatro pasos, la
corrección automática), más de cuatro niveles de anidación, una ruta de Windows sin sus barras, la carpeta que sale de
una variable, un programa armado de un texto (`env -S`, `sudo -s`), una comilla o un heredoc sin cerrar, y el programa
escrito con comodines o llaves. Así, una forma nueva pregunta por defecto. Los comentarios y el mensaje de un heredoc
con comillas se leen como el shell: no corren. Los alias y las funciones de la copia del shell que guarda la sesión se
leen como lo que corren: `ll` o `gst` no preguntan, y un alias que empuja pregunta como el push. Las redirecciones de la
salida (`2>&1`, `> log`, `2>/dev/null`) no son una duda. Sin ejecución ni camino rápido, nada de esto pasa. Si el gancho mismo
no carga, frena dentro de una ejecución, y fuera deja pasar con un aviso.

Lo que no ve: un guion o un programa que guarda sin nombrar git en el comando (`node guardar.js`, `bash guion.sh`,
un programa que lee el comando de un archivo), los alias propios del programa de la plataforma,
los comandos de pedido que no lo crean, ni lo mergean ni lo pasan a listo (la API, también la que pasa un borrador a listo; cambiarlo),
un borrador que pasa a listo por un camino que su conector no declara, los commits que hacen `merge`, `cherry-pick`, `revert`,
`am` o `commit-tree`,
un alias o una función de la sesión que se llama como un programa del PATH (`ls`) y guarda por dentro sin decirlo, y,
al marcar listo o mergear, un pedido de otra rama que la actual: lo empujado se mide en la rama de seguimiento de la
rama actual, que tiene que tener lo preparado (si no, frena y pide empujarla).
Frena de más: un alias o una función que dos copias del shell definen distinto, o cuyo cuerpo no se lee entero (son
pocos y no de uso diario). El push a la rama actual armada por otro comando (`$(git branch --show-current)`) se lee
como `HEAD`; una rama que sale de otro comando o de una variable frena con el ok, como destino incierto.

### La ejecución trabada de otra sesión

Una ejecución que quedó abierta en otra sesión le impide a esa sesión arrancar la siguiente. La designada la cierra
desde su pestaña:

- si la ejecución no está perdida, `marker.js clear-session <sesión>` la cierra sin firma;
- si quedó perdida (le falta el marcador o la copia de su apertura), `marker.js clear-session <sesión> --lost
  --for-session <sesión>` pide la firma `lost-run`. Corre sin ventana por la delegación, que la trae por defecto; con
  `lost-run` en `approvals.owner_only`, sale la ventana.

La ventana muestra la historia y la sesión que se cierran, que son las que nombra el comando. Donde la ventana no llega, se
aprueba con un click o un «aprobado» (ver «Aprobar sin terminal»). Si `--for-session` nombra
otra sesión, no se pide. `marker.js clear` cierra sólo la ejecución propia: con `--for-session` sale 2.
`marker.js restore <sesión>` rearma la ejecución perdida en la sesión que corre el comando, y firma para ésa.
