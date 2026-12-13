# Lo que corre la CI del pedido y lo que corre la máquina antes de empujar

Esta lista compara dos cosas. Por un lado, cada paso de la CI de un pedido (`scripts/ci/public-ci.sh` con
`TYCON_PUBLIC_CI_EVENT=pull_request`). Por otro, lo que corre la máquina en el commit (`.githooks/pre-commit-checks`) y
en el empuje (`scripts/hooks/pre-push-repo-rules.js`). Sirve para ver qué rojo puede aparecer recién en la CI.

La elección de las suites es la misma en los dos lados: el empuje llama a `scripts/tools/test-changed.js --pre-push`,
que usa `scripts/ci/suites-for-change.js` con los mismos argumentos que la CI del pedido. Lo que cambia es cuántas corre.

## Paso por paso

| Paso de la CI del pedido | En la máquina | Frena en la máquina |
|---|---|---|
| `node --check` de cada `.js` | No corre | — |
| `build/check.js` (paridad Claude y Codex) | Commit, si toca adaptadores, ganchos, el banco o `build/` | Sí |
| `build/generate.js --check` | No corre | — |
| Lint de corrección contra su línea de base | Commit | Sí |
| `suites-coverage.test.js` | Empuje, regla del repo | Sí |
| Las suites portables que elige el selector | Empuje: las mismas elegidas, pero sólo las de menos de 15 s y hasta 90 s en total | No: informa |
| Los casos de contrato de suites largas (ver abajo) | Empuje, regla del repo | Sí |
| T34b de `install-guard.test.sh`: la copia propia del freno de producción (ver abajo) | Empuje, regla del repo: `guard-libs-check.js` | Sí |
| Las 33 suites que piden sólo las skills | No corren | — |
| El banco de controles entero, si el pedido toca lo que lee | Empuje: sólo el banco de cada gancho tocado | No: informa |
| El banco con los casos de la base (puede pedir firma) | Empuje: el aviso de la firma dice si la puede pedir y arma el comando | No: avisa |
| Tamaño de los controles, dependencias que el banco copia, el arreglo reproduce | No corren | — (en la CI también sólo avisan) |
| Nombres en castellano sobre el rango | Commit, sobre lo preparado | Sí |
| El pre-commit sobre el rango, con los controles de la base | Commit, con los controles propios; la firma, el aviso del empuje | Sí; la firma, avisa |
| La versión | No corre: con la numeración por la etiqueta del merge, el pedido no toca el número | — |
| La imagen del sitio (`site-image.yml`, sólo en main) | Empuje: el caso T6b de `site-server.test.js`, que mira que el Dockerfile copie lo que el sitio carga | Sí |
| Windows en cada pedido | No corre en una Mac | — |

## Los casos de contrato

Son casos sueltos de suites que tardan de 20 a 90 s enteras. La puerta de pruebas del empuje nunca las elegía por su
tiempo, aunque el selector las nombrara. Los casos de una suite tardan 5 s como mucho. Si el commit que viaja todavía
no trae un caso (una rama sin main al día), no se corre, se dice y el empuje sale.

| Caso | Qué mira | Rojo que se veía recién en la CI |
|---|---|---|
| T6b de `site-server.test.js` | La imagen del sitio copia cada archivo que el sitio carga | T-958, el P8 del #2595, #2614, #2637 |
| T39a de `site-server.test.js` | El texto del sitio no nombra una nube fuera de `cloud/`, `auth-providers/` y `deploy/` | T-1034, #2512 |
| Los dos T16 de `split-contract.test.js` | Lo que carga el despachador partido es sensible | El de la 9.18: marker.js empezó a cargar código de pantalla |
| T20 de `first-story.test.js` | marker.js corre con las skills en un clon aparte | El de la 9.15: «Cannot find module» desde un clon aparte |
| T3 de `tycon-home.test.js` | El techo de rutas escritas a mano de la carpeta de configuración del agente | T-677: seis merges con el mismo rojo |
| Tres de `env-switches.test.js` | Cada variable que el código lee está en la lista única, con sus lectores | T-684: cinco pedidos con el mismo rojo |
| T4 de `harness-place.test.js` | El nombre del lugar del arnés, escrito sin declarar | T-1007: #2711 |
| T8 de `git-language.test.js` | Ningún archivo compara una frase de git sin fijar el idioma | T-1007: #2704 |
| Los dos del repo real de `test-house.test.js` | Ninguna prueba nueva arma su casa a mano, y la lista de las viejas sólo se achica | T-1007 |
| T8 del núcleo de `no-hardcoded-paths.test.js` | Ninguna ruta ni servicio fijo fuera de las excepciones | T-1007 |

Los cuatro últimos son controles rápidos que recorren todo el árbol. El selector no los elige porque no nombran el
archivo tocado. De cada suite corren sólo los casos que miran el árbol: los demás arman su juguete y los elige el
selector cuando hace falta. Medidos solos en la misma Mac mini con carga de 134 a 167, cuatro vueltas: suman de 3,5
a 6,1 s al empuje. T38 y T49 de `harness-place.test.js` también recorren el árbol, pero suman 5,5 s y ningún rojo los
pidió todavía: quedan en la CI.

Frenan como la CI: el mismo caso ya frena el pedido o la cola. Medido en la Mac mini de 10 núcleos con carga 13, tres
vueltas: las reglas de antes tardaban de 3 a 4,6 s y los casos nuevos suman de 5,4 a 6,4 s al empuje. Casi todo es
`env-switches.test.js` (4,4 s), que recorre el código entero buscando lecturas de variables.

## La copia propia del freno de producción

El empuje corre también `scripts/production/guard-libs-check.js` entero (T-1023). Mira que la copia propia del freno de
producción (`scripts/production/guard-libs/`) siga al día con las bibliotecas compartidas que copia. Es el mismo
control que corre T34b de `install-guard.test.sh`, una suite larga que el empuje no corre. Pasó dos veces en 7 horas
(#2730 y #2734): un cambio a `scripts/lib/shell-parse.js` dejó vieja la copia y el rojo salió recién en la CI.

No es una prueba sino el control mismo: sale 0 con la copia al día y 1 cuando alguien tiene que decidir. En rojo dice
qué copia quedó vieja y los dos arreglos (`refresh` o `keep`). Tarda menos de 1 s, así que corre siempre y no sólo
cuando se toca una compartida: así ve también el freno que empieza a usar algo que la copia no tiene. Lo que decide el
freno de producción no cambia.

## Lo que sigue corriendo sólo en la CI

- **Las suites largas enteras.** Una suite de más de 15 s no corre en el empuje. Si su contrato es de todo el repo y
  ya rompió en la CI, se suma su caso a `CASES` de `pre-push-repo-rules.js`.
- **Las suites que piden sólo las skills.** El corredor portable de la máquina corre las que no piden nada.
- **El banco entero.** Tarda unos 5 minutos; el empuje corre el de los ganchos tocados.
- **Windows.** La CI lo prueba en cada pedido; una Mac no.
