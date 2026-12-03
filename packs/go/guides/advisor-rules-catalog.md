# Catálogo de reglas del paquete go

Las reglas del revisor de Go. El arnés lee este catálogo junto al del núcleo: el cartel de un hallazgo crítico nombra la
regla, y el conteo la ve. Las instrucciones completas de cada regla, con lo que no cuenta, están en
`agents/go-reviewer.md`.

## Go (paquete go) — `go-reviewer`

| ID | Nombre | Fix típico |
|---|---|---|
| **GO-C1** | **Un error que se pierde entero**: una llamada que devuelve un error usada como instrucción suelta, sin asignar el resultado. No cuentan `fmt.Print*`/`Fprint*`, un `fmt.Scanln()` de pausa, una llamada diferida de limpieza (`defer Close`, `defer Rollback`), el borrado de un temporal ni los métodos que no fallan (`bytes.Buffer`, `strings.Builder`) | `if err := f(); err != nil { return fmt.Errorf("…: %w", err) }` |
| **GO-C2** | **Un `context.Context` que se corta**: `context.Background()`/`TODO()` o una variante sin contexto (`http.NewRequest`, `db.Query`) dentro de una función que ya recibió un `ctx`. No cuenta el contexto nuevo para apagar después de que el recibido se canceló | Pasar el `ctx` recibido: `http.NewRequestWithContext(ctx, …)`, `db.QueryContext(ctx, …)` |
| **GO-C3** | **Una goroutine sin salida**: un bucle que no termina ni mira `ctx.Done()`, o un envío a un canal sin búfer cuyo lector puede irse antes. No cuenta el trabajador de `main` que vive lo que vive el proceso | Un `select` con `case <-ctx.Done(): return`, un canal con búfer de uno, o `errgroup` |
| **GO-C4** | **`panic` en un paquete que no es `main`** por datos que llegan con el programa corriendo (una entrada, un archivo, la red). No cuentan las funciones `Must*`, `init()`, un invariante imposible con su comentario ni un mal uso de la API que el programador ve al probar (un nombre de opción que no existe) | Devolver un `error` |
| **GO-W1** | **Un error devuelto sin contexto**: una función exportada devuelve tal cual el error de otro paquete | `return fmt.Errorf("qué se hacía: %w", err)` |
| **GO-W2** | **Un recurso sin cerrar, o cerrado mal**: sin `Close` en algún camino, `defer` dentro de un bucle, o el error del `Close` de un archivo escrito descartado | `defer` justo después de abrir; en un bucle, una función por vuelta; para un archivo escrito, devolver el error de `Close` |
| **GO-W3** | **Pruebas repetidas sin tabla**: tres o más pruebas que repiten la misma llamada y comprobación cambiando sólo los datos | Una prueba de tabla con `t.Run` |
| **GO-W4** | **Un error descartado sin decir por qué**: `_ =`, `_, _ =` o `x, _ :=` sobre un error, sin un comentario | Un comentario que diga por qué no importa, o manejarlo |
