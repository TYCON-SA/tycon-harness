# Paquete de ejemplo: una acción extra

Un paquete para copiar, no para usar tal cual. El arnés no lo instala ni lo activa: vive fuera de `packs/`, que es donde
se buscan los paquetes.

| Archivo | Qué es | ¿Va al perfil del equipo? |
|---|---|---|
| `pack.json` | el manifiesto, con una sola acción: `write-note` («Anotar el paso») | sí |

`write-note` lee el contexto que le da el arnés (`TYCON_ACTION_CONTEXT`) y escribe el paso, el momento y el modo en
`note.txt` de su carpeta de salida (`TYCON_ACTION_OUT`). No toca ningún archivo del repo. El código va en el mismo
`pack.json` (`node -e`): el perfil del equipo no lleva programas sueltos.

**Probarlo, sin activarlo:**

```bash
node <arnés>/skills/tycon-pipeline/scripts/lib/extra-actions.js try \
  --pack-dir <arnés>/examples/packs/extra-action-example --action write-note \
  --step implement --moment after --repo <tu repo>
```

Sale 0 e imprime dónde quedó la nota.

**Copiarlo y activarlo:** copiá `pack.json` a `packs/<tu-paquete>/` en el repo del perfil de tu equipo (cambiá `name` por
el de la carpeta) y activalo con `packs.default`, como un paquete de revisores. Un paquete que trae acciones no necesita
revisores. **Prenderlo en un modo:** en `work_modes` de `team-repos.json`, en el paso que quieras,
`"actions": { "before": [], "after": [{ "action": "<tu-paquete>/write-note" }] }`.

Todo el detalle, en [guides/extra-actions.md](../../../guides/extra-actions.md)
([English](../../../guides/extra-actions.en.md)).
