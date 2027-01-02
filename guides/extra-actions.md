# Acciones extra antes y después de un paso

Un modo de trabajo puede correr acciones propias de la organización antes o después de un paso de la corrida: avisar a
otro sistema, anotar el paso en una planilla, dejar una nota. Esta guía es para quien escribe una acción y para quien la
prende en un modo. En inglés: [extra-actions.en.md](extra-actions.en.md).

## Qué es una acción extra

Un comando que corre en un momento fijo de la ejecución: antes o después de un paso, en la raíz del repo, sin consola en
el medio. Es para avisar o para hablar con otro sistema, no para tocar el código. Tampoco decide nada de la ejecución: no
aprueba y no salta pasos. Si falla, se anota; si el modo dice «frena si falla», la ejecución espera a que salga bien.

## Dónde vive

En un paquete revisado, nunca en la pantalla ni en el repo. La acción se escribe en `extraActions` del `pack.json` de un
paquete del perfil del equipo, pasa por el mismo pedido y la misma revisión que un paquete de revisores, y corre sólo en
los repos donde ese paquete está activo (`packs.default` y la lista `packs:` de `.tycon/advisors.yaml`). Un repo no
suma acciones propias. El modo, en `work_modes` de `team-repos.json`, sólo la nombra.

En una ejecución corre siempre lo instalado: el paquete que está en la carpeta `packs` del arnés de esa máquina. Ni
`TYCON_PACKS_DIR` ni `TYCON_PACKS_DEFAULT` cambian qué acción corre, y la lista `packs:` del repo se lee de lo
commiteado.

Un paquete que trae acciones no necesita revisores. El perfil del equipo no lleva programas sueltos: el comando va en el
mismo `pack.json` (`node -e "…"`), o llama a un guion que ya está en el arnés o en el repo.

## Cómo se declara

En el paquete:

```json
"extraActions": [
  { "id": "write-note", "name": "Anotar el paso", "run": ["node", "-e", "…"], "timeoutSeconds": 30 }
]
```

- `id`: minúsculas, números y guiones, hasta 40 letras. El modo la nombra `<paquete>/<id>`.
- `name`: lo que lee la persona, hasta 40 letras.
- `run`: el comando, palabra por palabra. `node` corre con el node del arnés. Otro comando sin carpeta (`git`, `python`)
  se busca sólo en el PATH, nunca en el repo: si no está, la acción falla y lo dice.
- `timeoutSeconds`: de 1 a 600; sin la clave, 120.

Una acción mal escrita no rompe el paquete: queda «no disponible», con su motivo, y falla al llegar su momento.

En el modo, cada paso lleva sus dos listas:

```json
"implement": { "on": true, "…": "…", "actions": { "before": [], "after": [{ "action": "mi-paquete/write-note", "stop_on_fail": false }] } }
```

Hasta 5 por momento, sin repetir. El nombre se valida por su forma; que el paquete esté instalado se mide al correr.

Para ver las acciones disponibles en un repo, con su paquete, su nombre y su tope, y las no disponibles con su motivo:

```bash
node skills/tycon-pipeline/scripts/lib/extra-actions.js list --repo <repo> [--json]
```

## En qué pasos va

En cualquiera de los once pasos, de cualquier modo. También en los de control: Validar la historia, Revisar el plan,
Correr las pruebas, Revisores, Revisión a fondo y Probar en vivo.

En un paso que el modo tiene apagado, la acción queda puesta y no corre: corre el día que el modo prende ese paso. Al
arrancar se dice cuáles son, y quedan anotadas (`extra-action-ignored`). Tampoco corren si el paso vuelve sólo en ese
trabajo, porque el cambio toca algo delicado.

Cuándo corre cada una:

- **Antes del Arranque**: antes de escribir el marcador, en cada `pipeline.js start`.
- **Después de un paso**: al cerrarlo, con sus propios controles ya pasados, antes de anotarlo hecho.
- **Antes de un paso**: al cerrar el anterior, una sola vez por corrida. Si no salió bien, vuelve a correr al cerrar
  ese paso.

Tres pasos no se cierran como los demás:

- **Revisar el plan** es parte de «Aprobar el plan»: las de antes corren con el plan armado, y las de después, al
  aprobarlo.
- **Revisión a fondo**: las de antes corren justo antes de preparar lo que va a mirar, y las de después, con su resultado.
  Si la revisión se saltea porque el cambio no la necesita, no corren.
- **Probar en vivo**: las de antes corren cuando se cierra todo lo anterior, y las de después, cuando la prueba pasó. En
  una historia con pantalla, si nadie anotó el paso, corren al cerrar «Preparar el pull request».

Si la corrida cambia de modo a mitad, corren las de la copia vigente; las que ya salieron bien no se repiten.

## Qué recibe

- Corre en la raíz del repo.
- En las palabras de `run` se reemplazan `TYCON_HARNESS_DIR`, `TYCON_REPO_DIR` y `TYCON_PACK_DIR` por la carpeta del
  arnés, la del repo y la del paquete, cuando son la palabra entera o el principio de una ruta
  (`TYCON_PACK_DIR/actions/x.js`). Adentro de un código (`process.env.TYCON_REPO_DIR`) quedan como están: las tres van
  también en el entorno.
- `TYCON_ACTION_OUT`: una carpeta propia en la carpeta de la ejecución, para lo que la acción quiera dejar.
- `TYCON_ACTION_CONTEXT`: la ruta de un JSON con `version`, `paso`, `momento`, `modo` (`id` y `nombre`), `repo`,
  `rama`, `tanda`, `historia` y `sesion`.

Lo que imprime queda en `<carpeta de la ejecución>/extra-actions/<paso>-<momento>-<paquete>.<id>.log`.

## Qué cuenta como falla

- Sale con un código distinto de 0: «salió N».
- No termina en su tope: «no terminó en N s».
- No está disponible en el repo: su paquete no está activo, o la acción está mal escrita.
- Cambió archivos del repo: se compara el `git status` entero de antes y de después, sin su carpeta de salida. Los
  cambios quedan como están, para que la persona los vea. Un cambio de otro (la persona, otra sesión) mientras corre
  la acción también cuenta, porque no se puede distinguir. El límite: un archivo que ya estaba modificado antes de
  correrla y la acción vuelve a tocar no cambia de renglón en el `git status`, y no se ve. Un commit de la acción
  también cuenta: mueve la rama.
- Imprime más de 16 MB: la salida se corta y cuenta como falla. Si la cortan desde afuera (una señal), «la cortaron».

Los resultados quedan en `extra-actions.json` de la carpeta de la ejecución, y no se escriben a mano: el freno de
edición lo trata como una constancia. Para volver a correr una que falló, `marker.js extra-actions retry`.

## «Frena si falla»

Con `"stop_on_fail": true`, una falla no deja seguir:

- antes del Arranque, la corrida no arranca y no queda marcador;
- después del Arranque, el Arranque queda abierto con el marcador puesto, y ningún otro paso se cierra hasta que salga
  bien;
- después de un paso, el paso no se cierra;
- antes de Implementar, no se puede editar código.

Las siguientes del mismo momento no corren («no corrió: frenó <nombre>»). Para destrabar, se arregla la acción y se
vuelve a cerrar el paso (o a correr `pipeline.js start`), o se corre `marker.js extra-actions retry`, que vuelve a
correr las de los momentos ya pasados que no salieron bien, sin cerrar ni abrir pasos. Sin «frena si falla», la falla
se anota y la corrida sigue.

**Después del Arranque**, `retry` levanta el freno y no cierra el Arranque: los demás pasos ya se pueden cerrar, y falta
correr `pipeline.js start`, que lo cierra. El mismo `retry` lo dice.

**La aprobación del plan se conserva.** Si una persona ya aprobó el plan escrito y falla una acción de después de
«Aprobar el plan», la aprobación queda guardada para esa ejecución. Con la acción arreglada, el paso se cierra otra vez
sin `--approved`. Se vuelve a pedir si cambia el plan o la maqueta, o si una revisión posterior del plan lo rechaza.

Una acción de antes de «Aprobar el plan» corre antes de guardar la aprobación: si falla, el plan se vuelve a aprobar. La
excepción es el click en el cuadro, que guarda la aprobación primero y deja las acciones para cuando la sesión cierra el
paso.

Cada resultado anota la carpeta de paquetes con la que corrió, y un «salió bien» vale sólo con esa misma carpeta: si la
ejecución sigue con un arnés instalado en otra carpeta, la acción vuelve a contar como pendiente.

## En un arreglo sin historia

Un arreglo sin historia no cierra pasos: sus acciones corren con un comando, `marker.js adhoc actions`, al empezar y
antes de guardar. Al abrir el arreglo se dice cuántas trae el modo.

- Las que van hasta antes de Implementar corren aunque el arreglo no haga ese paso. Con un modo que pide un plan, esperan
  a que una persona lo apruebe las de después de Armar, Revisar y Aprobar el plan, y las de antes de Implementar.
- Las que siguen corren cuando ya hay algo cambiado. Las de después de Correr las pruebas, Revisores, Revisión a fondo y
  Probar en vivo esperan a que eso esté hecho.
- Las de después de Preparar el pull request corren al cerrar el arreglo (`marker.js adhoc clear`), si se guardó algo.

Cada una corre una sola vez por arreglo, aunque el código cambie después. Una que falló se repite hasta que sale bien.
Para revisar el código están los revisores y la CI. Con «frena si falla», el arreglo no se guarda, o no se cierra, hasta
que salga bien.

Si el modo prende las horas, el mismo comando abre el registro, y se cierra con el arreglo. Si nadie corrió el comando, o
la herramienta falló, el pull request dice «Acciones extra sin correr: Abrir el registro de horas (después de Arranque): no
se abrió el registro de horas». Con una herramienta que maneja el agente, dice «no consta que se abriera» hasta que la
entrada queda anotada y el comando se vuelve a correr. Nunca frena. El pull request mira la rama en la que se abrió el
arreglo: si creás la rama después de abrirlo, no dice lo que quedó sin correr.

Si el modo prende el aviso de cierre, sale al cerrar el arreglo, si se guardó algo.

En dos casos no corre ninguna: en el arreglo de un rojo de la CI y en un arreglo que abrió sin modo.

## Qué queda en el pedido

El renglón del modo en el pull request suma «Acciones extra que no se pudieron hacer: <nombre> (<antes|después> de
<paso>): <motivo>» por cada una cuyo último resultado fue una falla. Una que falló y después salió bien no suma
renglón. Sin el registro de esta máquina, dice «Acciones extra: no medido en esta máquina».

## Lo que una acción no hace

- No cambia archivos del repo: eso es una falla.
- No imprime secretos: su salida queda en la carpeta de la ejecución y la pueden leer otros.
- No aprueba, no firma y no salta pasos.
- No corre en un gancho de la herramienta: corre dentro de los comandos de la corrida, igual en Windows, Linux y Mac,
  en Claude Code y en Codex.

## Las integraciones no son acciones extra

Cuatro cosas que el arnés ya hace con las herramientas de tu organización se prenden o se apagan en cada modo, como sus
demás opciones ([work-modes.md](work-modes.md)):

| Opción del modo | Paso |
|---|---|
| Abrir el registro de horas | Arranque |
| Pasar la tarjeta a activa | Arranque |
| Avisar el cierre | Preparar el pull request |
| Comentario con el estado en el pull request | Preparar el pull request |

- El modo dice si corren. Con qué herramienta, plataforma o canal lo dice la organización, como siempre.
- Lo que una máquina apaga sigue apagado ahí, aunque el modo lo prenda.
- Si una falla, el trabajo sigue y se cierra igual: no llevan «frena si falla».
- En un arreglo sin historia corren el registro de horas y el aviso de cierre. La tarjeta y el comentario no: ahí no hay
  tarjeta ni pasos que contar.

Las demás no dependen del modo, porque no corren antes ni después de un paso:

| Integración | Cuándo corre |
|---|---|
| Crear la tarjeta | Al escribir la historia, antes de arrancar |
| Cerrar la tarjeta y las horas | Al cerrar la historia, después del merge |
| Compilar el SQL | En cada commit |
| El control de las pruebas de los formularios | En la CI del producto |
| La memoria del proyecto | La usa el agente al armar el plan y al terminar |
| El aviso de que una sesión espera a una persona | Cuando la sesión espera, en cualquier momento |
| Los avisos de firmas, de la CI y de la coordinadora | Cuando pasa lo que avisan |

## Cómo se prueba

Una vez, fuera de una corrida, con un contexto de prueba:

```bash
node skills/tycon-pipeline/scripts/lib/extra-actions.js try --pack-dir <carpeta del paquete> --action <id> \
  --step implement --moment after --repo <repo>
```

Imprime el resultado, el motivo si falló y dónde quedó su salida. El ejemplo `examples/packs/extra-action-example` trae
una acción mínima para copiar.
