# Paquete go

Un revisor de las convenciones comunes de Go. Viene con el arnés y **apagado**: lo prende tu organización, sin copiar
nada.

> **`all` ahora incluye el revisor de Go.** Una organización con `packs.default: all` (o una máquina instalada con
> `--packs all`) lo tiene prendido. Corre sólo si el cambio toca código Go, y trae 4 reglas que frenan la historia.

En inglés: [README.en.md](README.en.md).

## Qué revisa

El revisor `go-reviewer` lee los `.go` que cambió la historia y marca lo que el código agrega o cambia.

| Frena la historia | Sólo avisa |
|---|---|
| Un error que se pierde entero: una llamada que devuelve un error y nadie mira el resultado | Un error que sale de una función exportada sin decir qué se estaba haciendo |
| Un `context.Context` que se corta: la cancelación o el plazo del pedido no llegan a lo que se llama | Un archivo, una respuesta HTTP o unas filas que no se cierran, o se cierran mal |
| Una goroutine que no termina nunca | Tres o más pruebas iguales que cambian sólo los datos, sin tabla |
| Un `panic` en un paquete que no es `main` por datos que llegan con el programa corriendo | Un error descartado a propósito sin un comentario que diga por qué |

Lo que cada regla deja afuera (por ejemplo, `fmt.Println`, un `defer f.Close()` de un archivo que sólo se lee, las
funciones `Must*` o `init()`) está en las instrucciones del revisor, `agents/go-reviewer.md`. El catálogo, con el
arreglo típico de cada regla, está en `guides/advisor-rules-catalog.md`.

## Cuándo corre

Cuando el diff toca un `.go`. Un cambio sólo de `go.mod` o `go.sum` no lo suma: ninguna regla mira ahí. Corre con el
modelo intermedio (`standard`), y en una vuelta de revisión vuelve a correr sólo si cambió un `.go`.

## Cómo se prende

En el perfil de tu equipo (`team-profile.json`), o en la pestaña Configuración del sitio, sección Paquetes:

```json
{ "packs": { "default": ["go"] } }
```

Con otros paquetes, van en la misma lista (`["go", "otro"]`); `"all"` prende todos los instalados. Un repo puede
achicar la lista con `packs:` en su `.tycon/advisors.yaml`. Sin perfil, una máquina lo prende con
`TYCON_PACKS_DEFAULT=go`.

## Cómo se examina

El examen trae un caso por regla que el revisor tiene que marcar y su gemelo corregido, que no tiene que marcar
(`exam/go-reviewer.json`). Se corre como cualquier examen de un paquete
([guides/reviewer-packs.md](../../guides/reviewer-packs.md), «Cómo se examina un revisor»):

```bash
node scripts/controls-bench/advisor-runner.js --pack packs/go --tool claude --runs 2
```

Cuesta unos dos minutos de modelo por caso y pasada.
