# Integración Azure DevOps — work items por story

En inglés: [ado-projects.en.md](ado-projects.en.md).

Esta guía cubre el puente entre las stories Mary+GOLD y los work items (WI) de Azure
DevOps: **al crear una story se crea automáticamente su WI en ADO**, y los work items se
transicionan a lo largo del ciclo de vida del pipeline.

---

## Ciclo de vida ADO de una story

```
crear story  ──►  tycon-story-work-item   ──►  WI creado en ADO  +  ado_work_item: <id> en frontmatter
implementar  ──►  tycon-pipeline Arranque            ──►  WI → Active
cerrar       ──►  tycon-pipeline Cerrar la historia  ──►  WI → Closed  +  comment de trazabilidad
```

| Momento | Componente | Acción ADO |
|---|---|---|
| Se crea la story `.md` | hook `on-story-create.js` → skill `tycon-story-work-item` | **Crea** el WI, lo linkea al Epic, escribe `ado_work_item:` |
| Empieza la implementación | `tycon-pipeline` `step-01-start` | Transiciona el WI a `Active` |
| Se cierra la story (post-merge) | `tycon-pipeline` `close-work-item` | Transiciona a `Closed` + postea comment con commits/CI/PR/tiempo |

El skill `tycon-story-work-item` cierra el único eslabón que faltaba: la **creación**. Antes
era manual (web de ADO + copiar el id al frontmatter).

---

## Creación automática del WI — cómo funciona

1. El dev crea una story con `tycon-create-story` /
   `gds-create-story`, o a mano.
2. El hook `PostToolUse` (matcher `Write`) `on-story-create.js` detecta —**por contenido,
   no por path**— una story Mary+GOLD recién creada sin `ado_work_item:` y emite un
   `system-reminder`.
3. El agente invoca el skill `tycon-story-work-item`, que:
   - resuelve la config ADO del repo,
   - auto-detecta el tipo de WI por process template,
   - arma los campos desde la story (título, descripción, ACs, priority),
   - **pide confirmación al dev** (HITL — nada se crea sin un "dale"),
   - crea el WI con `az boards work-item create`,
   - lo linkea como hijo del Epic (si hay mapeo),
   - escribe `ado_work_item: <id>` de vuelta en el frontmatter.

Si el repo no trackea en ADO (sin config), el skill hace **silent-skip** — no bloquea nada.

---

## `.tycon/ado-config.yaml` — config por repo

Es la **fuente de verdad** del mapeo repo→ADO. Va en el root del repo (junto a `.git/`).
Lo leen los tres componentes (`tycon-story-work-item`, el Arranque y «Cerrar la historia»).

```yaml
# .tycon/ado-config.yaml
ado_org: https://dev.azure.com/org-del-equipo
ado_project: Acme

# --- creación del WI (tycon-story-work-item) ---
ado_wi_type: ""                    # override del tipo. Vacío = auto-detectar por process.
ado_area_path: "Acme"            # default = nombre del project.
ado_iteration_path: ""             # ej "Acme\\Sprint 3". Vacío = backlog del project.
ado_auto_assign: false             # true = asigna el WI a `git config user.email`.
ado_default_tags: "tycon-pipeline" # tags para todo WI creado; separados por ";".
epic_links:                        # mapeo epic (frontmatter) → WI id del Epic/Feature en ADO.
  1: 12001
  2: 12002
  3: 12003

# --- transiciones de estado (Arranque / Cerrar la historia) ---
ado_state_active: "Active"         # estado "en progreso" del process template.
ado_state_closed: "Closed"         # estado "cerrado".
```

| Campo | Obligatorio | Notas |
|---|---|---|
| `ado_org` | sí | URL completa de la organización. |
| `ado_project` | sí | Nombre del project en ADO. |
| `ado_wi_type` | no | Si está, saltea la auto-detección. |
| `ado_area_path` | no | Default = `ado_project`. |
| `ado_iteration_path` | no | Vacío → el WI cae en el backlog. |
| `ado_auto_assign` | no | Default `false`. Decide si el pedido de una story se le asigna a quien la crea o la arranca (`git config user.email`). No frena el pedido que crea la noche: ése se asigna siempre al responsable de `owners` en `operations.json`, porque no tiene autor y sin asignado nadie lo vería. |
| `ado_default_tags` | no | — |
| `epic_links` | no | Sin entrada para un epic → el WI se crea suelto + warning. |
| `ado_state_active` | no | Default `Active`. Ver tabla de process templates abajo. |
| `ado_state_closed` | no | Default `Closed`. |

**Si no hay `.tycon/ado-config.yaml`**, la config se intenta resolver por env vars
(`TYCON_ADO_ORG` + `TYCON_ADO_PROJECT`) y, en última instancia, preguntando al dev. Cuando
se resuelve por env/pregunta, el skill ofrece **crear el archivo** para que las próximas
corridas no pregunten.

---

## Tipo de WI por process template

`tycon-story-work-item` detecta el process del project (`az devops project show ... --query
capabilities.processTemplate.templateName`) y elige el tipo. El match es por **substring
case-insensitive** del nombre del template — muchos projects usan nombres custom
(ej: Acme reporta `Acme Scrum`, no `Scrum`):

| El nombre del template contiene… | Tipo de WI creado | `ado_state_active` | `ado_state_closed` |
|---|---|---|---|
| `Scrum` | `Product Backlog Item` | `Committed` | `Done` |
| `Agile` | `User Story` | `Active` | `Closed` |
| `CMMI` | `Requirement` | `Active` | `Closed` |
| `Basic` | `Issue` | `Doing` | `Done` |

Si el nombre no matchea ninguno, fijar `ado_wi_type` + `ado_state_active` +
`ado_state_closed` a mano en la config.

---

## Tabla de referencia proyecto→ADO

Referencia para completar los `.tycon/ado-config.yaml` de cada repo. **La fila autoritativa
es siempre la del archivo en el repo** — esta tabla es solo orientativa y se completa a
medida que se cablea cada proyecto. **El pipeline no la lee** (desde 2026-09-26): sin
`.tycon/ado-config.yaml`, la organización sale de `ado.org` de la configuración del arnés
(`TYCON_ADO_ORG`, `~/.tycon/config.json` o el perfil del equipo), y sin eso Azure DevOps está
apagada en esa máquina — el paso lo dice en una línea y se saltea. El «default por proyecto
conocido» que antes citaban el Arranque y el cierre en ADO ya no existe.

La tabla de los proyectos del equipo (organización, `ado_project`, process y repos con `.tycon/ado-config.yaml`) vive
en los datos internos del equipo («Proyectos de Azure DevOps»). El `.tycon/ado-config.yaml` va en el root de **cada
git repo que contiene stories** (el skill hace walk-up hasta el primer `.git/`); un repo que no trackea en ADO no
necesita config (silent-skip).

---

## Dónde vive el hook

El hook vive con su integración, en `integrations/azure-devops/scripts/on-story-create.js`, y
no se registra a mano: lo lanza el despachador del pipeline (`dispatch.js`) en cada `Write` de
una story, si la integración de ADO está prendida en la organización o en el repo. Antes vivía en
`skills/tycon-story-work-item/scripts/`; una máquina que todavía lo tenga registrado con esa
ruta lo pierde de su configuración en la próxima actualización del arnés.

El hook es no-bloqueante (`exit 0` siempre) y barato: filtra por contenido del archivo y
solo emite cuando detecta una story Mary+GOLD nueva sin `work_item:` (ni `ado_work_item:`).

---

## Requisitos

- `az` CLI con la extensión `azure-devops`: `az extension add --name azure-devops`.
- `AZURE_DEVOPS_EXT_PAT` exportada — token con scope **Work Items: Read & Write**. Es la
  misma variable que usan el Arranque y «Cerrar la historia».

Sin CLI o sin token, el skill avisa una línea y termina — no bloquea la creación de stories
ni el pipeline.

---

## Anti-patterns

- ❌ Hardcodear el id de un Epic para el parent link. Usar `epic_links` en la config; sin
  mapeo → WI suelto + warning.
- ❌ Crear el WI sin confirmación del dev. Stories descartadas dejan WIs huérfanos.
- ❌ Bloquear la creación de la story o el pipeline por un error de ADO. Siempre log + seguir.
- ❌ Asumir que todos los projects usan process Agile. Auto-detectar o fijar `ado_wi_type`.

## Los pendientes del equipo

Si el perfil del equipo elige Azure DevOps para los pendientes, cada pendiente es una Task del proyecto que dice el
perfil (las cuatro plantillas de proceso la tienen), con la etiqueta `pendiente/<tipo>` y la clave al principio del
título («DEF-12 · …»):

```json
"integrations": { "platform": { "pending": "azure-devops", "pending_place": { "project": "Producto", "org": "acme" } } }
```

Sin `org`, la organización de la máquina (`ado.org`); `type` cambia el tipo de pedido. Se crean, se listan y se cierran
sólo por la puerta de los pendientes (`scripts/lib/pending/pending.js`). Abierto o cerrado sale de la categoría del
estado en el proceso, no de su nombre. Cerrar como hecho lo pasa al primer estado «Completed» del tipo, y como
descartado al primero «Removed» (Basic no tiene: va a «Done»); el motivo queda en la discusión.

## Por qué existe

Para que el pipe de creación de historias, para todos los devs en
todos los proyectos, cree el work item en ADO cada vez que se crea una story. El pipeline ya
tenía el **consumo** del `ado_work_item:` (el Arranque y «Cerrar la historia»); faltaba la **creación**.

## La URL de un repo

Donde el núcleo pide «la dirección del repo» y el repo vive en Azure DevOps, la forma es
`https://dev.azure.com/<org>/<proyecto>/_git/<repo>` (por ejemplo, el repo del perfil del equipo en
`npx @tyconsa/harness@latest --team …`, en `harness.js team-init --profile-repo …` o en `install --version`). En GitHub
alcanza con `org/repo`.
