# Modelos de los órdenes posibles y pruebas al azar

Al armar el plan de una historia de producto, el agente puede sugerir en el chat una de estas dos pruebas. Es una
sugerencia: no frena nada, y sin un sí de la persona no se escribe ni se instala nada. En inglés:
[formal-checks.en.md](formal-checks.en.md).

| La persona dice | Qué se hace | Cuándo sirve |
|---|---|---|
| «hacé el modelo» | Un modelo chico en TLA+, que prueba todos los órdenes | Dos cosas cambian el mismo dato, y un orden hace daño |
| «sumá la prueba al azar» | Una prueba que inventa cientos de datos | Plata, fechas, o un formato que se escribe y se vuelve a leer |

## El modelo

Un ejemplo: un mensaje pasa de enviado a entregado, y de entregado a leído. Los avisos «entregado» y «leído» llegan por
separado. Si «entregado» llega tarde, el mensaje vuelve de leído a entregado. `MessageStatus.tla`:

```tla
---- MODULE MessageStatus ----
EXTENDS Naturals
CONSTANT OnlyForward
VARIABLE status              \* 1 enviado, 2 entregado, 3 leído
Init == status = 1
Arrive(n) == status' = IF OnlyForward /\ n < status THEN status ELSE n
Next == Arrive(2) \/ Arrive(3)
Spec == Init /\ [][Next]_status
NeverBack == [][status' >= status]_status
====
```

Y `MessageStatus.cfg`, sin el arreglo:

```
SPECIFICATION Spec
PROPERTY NeverBack
CONSTANT OnlyForward = FALSE
```

Encuentra la falla: `Action property NeverBack is violated`, con el orden que la causa (1, 3, 2). Con el arreglo,
`OnlyForward = TRUE`, recorre todos los estados y dice `No error has been found`.

Cómo lo hace el agente:

1. Escribe los dos archivos **en la carpeta de la ejecución**, donde está el plan. Van al repo sólo si la persona lo pide:
   un modelo guardado que nadie vuelve a correr envejece.
2. Lo corre primero como dice la historia y, si aparece una falla, otra vez con el arreglo: cambia ese valor en el `.cfg`.
3. Cuenta el resultado en dos renglones: qué orden falla y qué cambia en el plan. Si la primera vez no falla, dice
   «el modelo no mostró la falla que sugerí»: el orden puede no hacer daño, o el modelo puede estar mal escrito.

Un sí que llega con el plan ya aprobado no lo cambia. Si el modelo encuentra una falla, el agente se lo dice a la persona,
y ella decide. Un modelo prueba la idea, no el código: uno mal escrito da tranquilidad falsa.

### Qué hace falta

Java 11 o más (`java -version`) y `tla2tools-1.7.4.jar` en `~/.tycon/tools/`. El instalador del arnés no los pone. Un jar de
otra versión que ya esté ahí no se toca.

- **Java en Mac**: `brew install --cask temurin`
- **Java en Windows**: `winget install --id EclipseAdoptium.Temurin.21.JDK -e`
- **El jar**, en Mac o en Git Bash de Windows, si todavía no está. La dirección oficial sale de una prueba del arnés:

```bash
MODEL_TEST=~/.claude/tycon-harness/scripts/tests/signature-model.test.sh
mkdir -p ~/.tycon/tools
curl -fL -o ~/.tycon/tools/tla2tools-1.7.4.jar "$(sed -n 's/^JAR_URL="\(.*\)"$/\1/p' "$MODEL_TEST")"
shasum -a 256 ~/.tycon/tools/tla2tools-1.7.4.jar   # en Git Bash: sha256sum
```

Tiene que dar `936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88`. Si da otra cosa, se borra ese archivo
y no se usa. La huella se comprueba antes de cada ejecución, también si el jar ya estaba.

Correrlo, desde la carpeta del modelo:

```bash
java -cp ~/.tycon/tools/tla2tools-1.7.4.jar tlc2.TLC -metadir "$(mktemp -d)" -config MessageStatus.cfg MessageStatus.tla
```

Si falta Java, el agente no lo instala. Dice «No pude correr el modelo: falta Java 11 o más», con el comando para
instalarlo, y sigue. El modelo queda escrito y el plan no cambia. Si falta el jar, o la ejecución termina sin ninguno de
los dos resultados de arriba, también dice «No pude correr el modelo», con el motivo. Nunca lo cuenta como hecho.

## La prueba al azar

Con el sí, el plan suma la prueba y, si falta, la librería. Una librería nueva cambia el archivo de dependencias, y por eso
ese plan lo aprueba una persona. Con el plan ya aprobado no se toca: la prueba va en un cambio aparte.

**React/TS**: `npm install --save-dev fast-check@4`. La versión 5 pide Node 22.12 o más.

```ts
test('las cuotas suman el total', () => {
  fc.assert(fc.property(fc.integer({ min: 1, max: 10_000_000 }), fc.integer({ min: 1, max: 36 }), (cents, count) =>
    installments(cents, count).reduce((a, b) => a + b, 0) === cents), { seed: 42 });
});
```

**.NET**: `dotnet add package FsCheck.Xunit --version "3.*"`, en el proyecto de pruebas. Pide xunit 2.

```csharp
[Property(Replay = "42,43")]
public bool Installments_add_up(PositiveInt cents, PositiveInt count) =>
    Installments.Split(cents.Get, count.Get).Sum() == cents.Get;
```

Si cada cuota se redondea por su lado, las dos librerías encuentran el mismo caso: 1 centavo en 2 cuotas.

Tres reglas:

1. **La semilla va escrita en la prueba** (`seed`, `Replay`): la CI corre siempre los mismos datos.
2. **El azar de verdad, sólo a mano**: se saca la semilla, se corre, y ese cambio no se guarda.
3. **Cada rojo queda como prueba fija**, con los datos que fallaron, además de la prueba al azar.
