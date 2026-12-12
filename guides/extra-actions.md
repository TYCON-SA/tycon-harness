# Acciones extra antes y después de un paso

Un modo de trabajo puede correr acciones propias de la organización antes o después de un paso de la corrida: avisar a
otro sistema, anotar el paso en una planilla, dejar una nota. Esta guía es para quien escribe una acción y para quien la
prende en un modo. En inglés: [extra-actions.en.md](extra-actions.en.md).

## Qué es una acción extra

Un comando que corre en un momento fijo de la corrida: antes o después de un paso, en la raíz del repo, sin consola en el
medio. No decide nada de la corrida: no aprueba, no salta pasos, no cambia el código. Si falla, se anota; si el modo dice
«frena si falla», la corrida espera a que salga bien.

## Dónde vive

En un paquete revisado, nunca en la pantalla ni en el repo. La acción se escribe en `extraActions` del `pack.json` de un
paquete del perfil del equipo, pasa por el mismo pedido y la misma revisión que un paquete de revisores, y corre sólo en
los repos donde ese paquete está activo (`packs.default` y la lista `packs:` de `.tycon/advisors.yaml`). Un repo no
suma acciones propias. El modo, en `work_modes` de `team-repos.json`, sólo la nombra.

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
- `run`: el comando, palabra por palabra. `node` corre con el node del arnés.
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

En los pasos que hacen el trabajo: Arranque, Armar el plan, Aprobar el plan, Programar y Guardar el cambio. No en los
de control (Revisar la historia, Revisar el plan, Correr las pruebas, Revisores automáticos, Revisión a fondo y Probar
en vivo): una acción ahí podría tocar lo que el control mide. Un modo con una acción en un paso de control es un modo
roto; una copia vieja que la traiga igual no la corre y lo anota (`extra-action-ignored`).

Cuándo corre cada una:

- **Antes del Arranque**: antes de escribir el marcador, en cada `pipeline.js start`.
- **Después de un paso**: al cerrarlo, con sus propios controles ya pasados, antes de anotarlo hecho.
- **Antes de un paso**: al cerrar el anterior, una sola vez por corrida. Si no salió bien, vuelve a correr al cerrar
  ese paso.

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
  bien (se destraba volviendo a correr `pipeline.js start`);
- después de un paso, el paso no se cierra;
- antes de Programar, no se puede editar código.

Las siguientes del mismo momento no corren («no corrió: frenó <nombre>»). Para destrabar, se arregla la acción y se
vuelve a cerrar el paso (o a correr `pipeline.js start`), o se corre `marker.js extra-actions retry`, que vuelve a
correr las de los momentos ya pasados que no salieron bien, sin cerrar ni abrir pasos. Sin «frena si falla», la falla
se anota y la corrida sigue. Cada resultado anota la carpeta de paquetes con la que corrió, y un «salió bien» vale sólo
con esa misma carpeta: con otra (`TYCON_PACKS_DIR`), la acción vuelve a contar como pendiente.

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

## Las acciones del arnés

Tres integraciones de hoy son acciones extra del arnés, no de un paquete. El modo las nombra `harness/<id>`, como
`<paquete>/<id>`. No lanzan un programa: deciden si la parte de hoy corre, y esa parte corre donde corre hoy, con el
agente y la persona si hacen falta. Cada una tiene un único momento.

| Acción | Qué hace | Momento | Disponible si |
|---|---|---|---|
| `harness/time-tracking-start` | Abrir el registro de horas | Después del Arranque | La organización eligió herramienta de horas (`integrations.timeTracking`) |
| `harness/work-item-activate` | Pasar la tarjeta a activa | Después del Arranque | Hay plataforma elegida para las tarjetas (`integrations.platform`). Sin id de tarjeta en la historia, no aplica |
| `harness/notify-run-closed` | Avisar el cierre de la ejecución | Después de Guardar el cambio | La organización no apagó los canales de aviso: sólo `integrations.notify.channels: []` la deja no disponible |

`extra-actions.js list` las muestra primero, en «Del arnés». Un paquete que se llame `harness` no puede taparlas: sus
acciones quedan «no disponibles».

Funcionalidad nueva y Mejora traen las tres, sin «frena si falla»: es el recorrido de siempre. Cambio chico y Urgencia no
traen ninguna, porque el camino corto no tiene esas partes. Las tres se apagan sacándolas del modo.

**El comentario vivo** es una casilla del modo, `status_comment: true|false`. Sin la clave vale `true` en un modo con
historia y `false` en uno sin historia; `true` con `story: "none"` es un modo roto. Con registro, reemplaza a
`pipeline.status_comment` del perfil.

**Quién gana, la máquina o el modo.** Sin «frena si falla», gana la máquina: si apaga una parte, la parte no corre y el
pedido dice «Acciones extra apagadas en esta máquina: <nombre> (<qué la apagó>)». La apagan `TYCON_TIME_TRACKING=none`,
la variable vieja de la herramienta de horas o las mismas claves en el archivo de la máquina, Azure DevOps sin configurar en la máquina, o ningún
canal de aviso listo. Con «frena si falla», gana el modo: las horas usan la herramienta del perfil del equipo, y lo que
la máquina apaga cuenta como falla. La casilla del comentario no tiene «frena si falla»: `TYCON_STATUS_COMMENT=0` lo
apaga siempre.

**Con «frena si falla».** Una parte del Arranque deja el Arranque abierto hasta que salga bien; `start-warning` no la
da por fallada. Se hace la parte y se vuelve a correr `pipeline.js start`. El aviso del cierre sale antes de cerrar
nada: si no sale, `marker.js clear` termina con error, no escribe nada y la ejecución sigue abierta.

**Al cerrar la historia.** Si ninguna tanda abrió el registro de horas, no se cierran horas y se dice. Si falta la
constancia del modo de alguna tanda, se cierran como siempre. La tarjeta se cierra como hoy en cualquier modo con
historia.

Sin registro de la rama, todo es como hoy. Esto queda apagado hasta la salida de los modos (9.24).

## Lo que no es una acción

Estas integraciones quedan donde están, y por qué:

| Integración | Por qué no es una acción |
|---|---|
| Crear la tarjeta | Pasa al escribir la historia, antes de que exista una ejecución |
| Cerrar la tarjeta y las horas | Pasa después del merge, en «Cerrar la historia», sin marcador ni modo vigente |
| Compilar SQL | Es un control del commit: lo que mide no puede depender del modo |
| Formularios sin pruebas | Es un control del cierre, por la deuda de pruebas del repo |
| La memoria del proyecto | Corre en cada sesión, haya o no ejecución |
| Los ganchos de sesión | Son de la herramienta, no de un paso de la ejecución |
| Los avisos de firmas, de la CI y de la coordinadora | Esperan a una persona o a otra sesión: no tienen un momento fijo |

## Cómo se prueba

Una vez, fuera de una corrida, con un contexto de prueba:

```bash
node skills/tycon-pipeline/scripts/lib/extra-actions.js try --pack-dir <carpeta del paquete> --action <id> \
  --step implement --moment after --repo <repo>
```

Imprime el resultado, el motivo si falló y dónde quedó su salida. El ejemplo `examples/packs/extra-action-example` trae
una acción mínima para copiar.
