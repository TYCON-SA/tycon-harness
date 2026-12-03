# Paquetes

Un paquete es lo que una organización suma al núcleo para su stack: revisores, skills, guías y plantillas, en una
carpeta `packs/<nombre>/` con su `pack.json`. El núcleo trae uno solo, `go/` (las convenciones comunes de Go), y viene
apagado: lo prende la organización como a cualquier otro.

**`all` ahora incluye el revisor de Go**: corre sólo si el cambio toca código Go, y trae 4 reglas que frenan la historia
([go/README.md](go/README.md)).

Los paquetes de una organización viven en el repo de su perfil y llegan a cada máquina con la capa del equipo. Se
activan con `packs.default` (`all`, `none` o una lista de nombres), desde la sección Paquetes de la pestaña
Configuración del sitio o en el perfil del equipo; un repo puede achicar la lista con `packs:` en su
`.tycon/advisors.yaml`.

Para armar uno propio —qué archivos lleva, cuándo corre un revisor, cómo se activa y cómo se examinan sus revisores—
está la guía `guides/reviewer-packs.md`, con un paquete de ejemplo para copiar en `examples/packs/svelte-fastapi/`.

Lo que un `pack.json` puede declarar (revisores con su condición, superficie y profundidad; las carpetas `skills/`,
`agents/`, `guides/` y `templates/`) está en `guides/agent-architecture.md`, sección «Paquetes de revisores».

Un paquete también puede traer reglas que el asistente tiene que tener siempre cargadas: los `.md` de
`packs/<nombre>/claude-md-blocks/`. Se escriben en las reglas del asistente de cada persona (`~/.claude/CLAUDE.md` y,
con Codex, `~/.codex/AGENTS.md`) mientras la organización activa el paquete, y se van solas cuando deja de activarlo.
El detalle, en la misma sección.

Y puede traer notas para los revisores del núcleo (`packs/<nombre>/reviewer-notes/<revisor>.md`): cómo se aplican sus
reglas en el stack del paquete. Con el paquete activo en un repo, cada nota le llega a su revisor en el contexto de la
vuelta. También en la misma sección.
