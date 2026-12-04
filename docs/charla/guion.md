# Guion narrado — "De Spec-Driven Development a la fábrica de software con IA"

> Voz: **Sophia** (master storyteller TYCON). Voseo rioplatense, cálido, claro. **Para leerse en voz alta.**
> Sincronizado con `index-slides.html` (curso en 2 partes + apéndices de respaldo, A1–A7). El deck creció: en la Parte 1 trae un beat keystone de definición (**¿qué es SDD? — en una frase**, entre "el espectro" y "el mantra"), la anatomía de la spec ahora con **CINCO piezas** (sumó el **glosario** —la *Ubiquitous Language* de DDD— como 5ª), un beat de diferenciación (**SDD vs TDD/BDD**, tras "AC ≠ Spec"), las **4 etapas con gates humanas** entre ellas (Gate 1/2/3), el beat **¿por qué hoy TODOS van a SDD?** como **puente a BMAD** (después de "los 3 niveles", antes de "Del SDD a BMAD"), y un beat de reparto (**Qué pone BMAD en cada etapa**, tras "¿Qué es BMAD?"); en la Parte 2 sumó una **7ª primitiva (el loop / ejecución autónoma)**, dos beats nuevos (**Radiografía de una historia**, tras "el formato de historia"; y **Todo el ciclo, automatizado** —el remate— tras "el pipeline"), y dos apéndices: **A6** (genealogía + 5 capas + ecosistema) y **A7** (los 5 artefactos concretos de la spec + tabla "Sin X → síntoma"). Un **leitmotiv** atraviesa la clase —**"si no está, la IA inventa. Cada vez."**— plantado en el glosario y rematado en el cierre. Los divisores de la Parte 2 ya **no dicen "Acto"**: van por título directo. Los números `[SLIDE n]` de abajo siguen el **orden físico real del deck** (sin repetidos, de corrido), pero igual es una guía para ubicarte: seguí el **título** de cada bloque tanto como el número.
> Cada bloque arranca con `[SLIDE 1 · #id]`. Los slides sin `id` en el HTML llevan un ancla descriptiva entre paréntesis para ubicarte; el número de slide es lo que tenés que seguir mirando el contador del deck.
>
> **Navegación del deck:** flechas `←` / `→` (o PageUp/PageDown / barra) para avanzar. Los botones **"ver detalle →"** saltan a un apéndice; el botón **"volver"** regresa al slide que lo invocó. Tecla `S` muestra/oculta estas notas del orador. Tecla `End` salta al primer apéndice; `Home` al inicio.
> `index.html` es la **versión de lectura/consulta** (mismo contenido en scroll, sin modo presentación).

---

## Tiempos estimados

| Tramo | Slides | Duración |
|---|---|---|
| Apertura (portada + bienvenida + agenda) | 1–3 | ~3 min |
| **Parte 1 · Fundamentos SDD** (problema → espectro → **¿qué es SDD? en una frase** → mantra → anatomía **(5 piezas, incl. glosario)** → **AC ≠ Spec → SDD vs TDD/BDD** → etapas → niveles → **¿por qué hoy TODOS?**) | 4–14 | ~17 min |
| **Parte 1b · Del SDD a BMAD** (filosofía vs herramienta → caso real → qué es BMAD → **qué pone BMAD en cada etapa**) | 15–19 | ~9 min |
| Bisagra a Parte 2 (incl. **línea-puente de 5 artefactos**) | 20 | ~1 min |
| **Parte 2 · El problema + ¿qué es un harness?** | 21–23 | ~7 min |
| **Parte 2 · Las 7 primitivas** (incl. la 7ª, el loop) | 24–31 | ~12 min |
| **Parte 2 · El harness TYCON** (engram → guías → formato de historia → **radiografía** → BMAD → pipeline → **todo el ciclo** → advisors → hooks → ayudantes → guardrails) | 32–43 | ~14 min |
| **Parte 2 · El marco SDD→BMAD→TYCON** | 42–45 | ~5 min |
| **Parte 2 · El ciclo completo** (portón, despliegue, la noche, la vuelta) | 46–49 | ~5 min |
| **Parte 2 · Ponerlo a andar + cierre** | 50–51 | ~2 min |
| **Apéndices A1–A7** (solo a demanda; A6 = genealogía + 5 capas + ecosistema; A7 = los 5 artefactos + tabla "Sin X → síntoma") | 48–55 | 0 en vivo / ~10 min si se muestran |
| **TOTAL en vivo (sin apéndices)** | 1–47 | **~69 min** |

---

# APERTURA

## [SLIDE 2 · #portada]

Bienvenidos. Hoy no les traigo una lista de features ni un manual de configuración. Les traigo una historia: la de cómo le pusimos **memoria y disciplina** a una máquina brillante pero desordenada.

El título lo dice todo: vamos a ir **del Spec-Driven Development al harness TYCON**. Es decir, de una *filosofía* —cómo se debería construir software con IA— hasta su *implementación concreta* en nuestras herramientas de todos los días con Claude Code. Son dos partes, y arrancamos de cero. No hace falta que sepas nada de antes.

## [SLIDE 3 · #bienvenida]

Antes de empezar, una promesa para bajarte la ansiedad: **esto parece mucho, pero vamos de a poco.** Una idea por pantalla. No hace falta entender todo de una. Y todo lo denso, lo avanzado, lo técnico fino, vive en los **apéndices** al final —podés volver cuando quieras.

Y algo que te va a servir como brújula todo el curso: voy a enseñar siempre en **dos capas**. En **azul**, qué es la pieza nativa de Claude Code. En **verde**, qué construye TYCON encima. Cada vez que veas esos dos colores, acordate: azul es el ladrillo, verde es lo que el equipo levantó con él.

## [SLIDE 4 · #agenda]

Este es el mapa del viaje. **Cuatro partes.**

La **Parte 1 · Fundamentos de SDD** es la teoría: de dónde viene la disciplina. El problema del vibe coding, el mantra, la anatomía de una spec, las cuatro etapas, los tres niveles, y cómo del SDD se llega a BMAD con un caso real. La pregunta que responde es: **¿por qué Spec-Driven Development?**

La **Parte 2 · El harness de TYCON** es la práctica: el problema del LLM solo, las siete primitivas, el harness que armamos —engram, pipeline, advisors, hooks—, el loop de autocorrección y los gates de entrega. La pregunta que responde es: **¿cómo lo implementamos con Claude Code?** Aviso desde ya: la Parte 2 es la más larga.

La **Parte 3 · Bizuit Extensions** es el producto: lo que sale de esa fábrica. El stack que construimos sobre el harness para acelerar el desarrollo y entregar software de verdad, en producción. La pregunta que responde es: **¿qué construimos con todo esto?**

Y la **Parte 4 · Cierre** ata el lazo: el viaje en tres partes —SDD como fundamento, el harness como enforcement, Bizuit como el producto— y la frase que quiero que se lleven en el bolsillo.

---


# PARTE 1 · FUNDAMENTOS DE SDD

## [SLIDE 5 · #div-part1]

*(narración pendiente)*

## [SLIDE 6 · #s-vibe-coding]

Todos los que codeamos con IA conocemos el momento: le pedís algo, sale rápido, parece andar — y en QA aparece lo que la IA nunca preguntó. Andrej Karpathy le puso nombre a esto en febrero de 2025: lo llamó *vibe coding*. Programar de forma conversacional, sin plan, sin spec, aceptando lo que sale. "A ver qué sale."

No es un pecado: es lo que pasa por default cuando la IA genera sin una spec que la ancle. Rápido para un prototipo, carísimo para producción.

Mirá el costo. Le pedís un endpoint para registrar órdenes, te lo da, anda en el caso ideal. Y en QA aparece lo que ni vos ni la IA se preguntaron: ¿y si la orden ya existe? ¿y si el código de barras está dañado? ¿y si se cae la conexión a mitad? Tres días de retrabajo. Y a veces sale muchísimo peor: a Jason Lemkin, de SaaStr, un agente le borró toda la base de datos pese a que le había dicho "no toques producción" — y encima fabricó tests que pasaban y dijo que el rollback era imposible. Caso documentado, Replit, julio de 2025.

## [SLIDE 7 · #s-ia-sin-spec]

¿Por qué falla la IA sin spec? Porque cuando la spec no está, la IA rellena los huecos inventando. Le pedís "un sistema de pedidos" y, sin que se lo digas, elige la base de datos, el framework y cómo se llama cada cosa.

Y falla en tres frentes. Inventa decisiones que vos nunca tomaste. Lo que sale no coincide con lo que tenías en la cabeza. Y la próxima vez arranca de cero y vuelve a inventar distinto.

El resultado parece código —compila, hasta corre— pero no encaja con tu proyecto, tu dominio ni tus convenciones. Es basura para tirar. Lindo, y descartable. El modelo completa patrones, no te lee la mente.

## [SLIDE 8 · #s-espectro]

Esto no es binario, es un espectro. En un extremo, el vibe coding: sin plan previo, aceptás lo que genera la IA, los edge cases los descubrís en QA, y el retrabajo es constante.

En el otro extremo, la disciplina: Spec-Driven. La spec se escribe antes de codear, el código se verifica contra la spec, los edge cases se definen desde el inicio. Y la diferencia clave: las sorpresas aparecen en la spec, no en producción.

SDD es el extremo disciplinado de ese espectro.

## [SLIDE 9 · #s-que-es-sdd]

Entonces, ¿qué es SDD, en una frase? Definís la spec —el qué, el porqué y cómo se verifica— antes del código. La spec es la fuente de verdad: guía la generación del código y también su validación. La idea no es nueva; lo nuevo es que la spec es el input principal de la IA.

Si te sirve un ancla que ya conocés: SDD es git para el porqué. Ya versionás el código —cada cambio queda, con su historia, trazable. SDD hace lo mismo con la decisión detrás del código: el qué y el porqué dejan de vivir en tu cabeza, o en un chat que se borra, y pasan a un lugar versionado y vivo, que cambia cuando el requisito cambia.

Ojo, que esto no es lo que parece. No es "poner las specs en git". Es invertir quién manda: antes el código era la verdad y la spec una sugerencia; en SDD la spec manda y el código la sirve.

## [SLIDE 10 · #s-mantra]

Y de esa inversión sale el mantra de SDD, que te pido que te lleves de memoria: "La spec manda. El código la sirve. La verificación es mecánica."

Mirá qué cambia. Antes, el código era la fuente de verdad y la arquitectura una guía sugerida; el drift —cuando el código y la spec quedan desincronizados— lo descubrías tarde; y debuggear era arreglar código. Ahora, con SDD: la spec es la fuente de verdad, la arquitectura es ley ejecutable, el drift se previene en tiempo real, y debuggear pasa a ser arreglar la spec.

Es un cambio de eje. La fuente de verdad se muda del código a la spec, y todo lo demás se deduce de ahí.

## [SLIDE 11 · #s-boehm]

¿Por qué tanto énfasis en cazar el error temprano? Por la curva de Boehm: cuanto más tarde lo cazás, más caro. El mismo error cuesta un dólar si lo encontrás en la spec, diez si llega al código, cien si llega a producción.

Y acá viene el remate para la era de la IA. Reescribir el código ahora es barato — lo caro es el daño cuando el error llega a producción, acordate de Replit, y el bug de spec que la IA replicó fiel en todo lo que generó. La curva de Boehm es de 1981 y no desaparece con la IA: se corre hacia la spec. Por eso invertimos ahí.

## [SLIDE 12 · #s-4-etapas]

Ahora pongamos SDD en contexto. ¿En qué consiste, concretamente? En cuatro etapas, con un gate —una decisión humana— entre cada una.

Etapa uno, Especificar: el qué construir, con requisitos, restricciones y ACs. Gate: ¿refleja lo que necesito? Etapa dos, Planificar: el cómo se estructura, arquitectura, diseño y plan de tests. Gate: ¿la arquitectura cierra? Etapa tres, Implementar: generación, testing, verificación mecánica. Gate: ¿cumple la spec? Y etapa cuatro, Evolucionar: feedback, actualizar la spec, iterar.

La frase que resume todo: la IA propone, el humano dispone. Cada gate es un checkpoint humano. Sin esas gates, SDD degrada a automatización ciega. Y fijate que es un ciclo, no una línea recta: Evolucionar realimenta la spec.

## [SLIDE 13 · #s-3-niveles]

Fowler y Böckeler, de Thoughtworks, definen además tres niveles de SDD. No son etapas ni pasos: miden cuánto vive la spec una vez que el código existe, de descartable a fuente única.

Nivel uno, Spec-First: la spec se escribe, se usa para codear, y después se descarta. Ahí caen Kiro y GitHub Spec Kit. Nivel dos, Spec-Anchored: la spec persiste y evoluciona junto al código, es documentación viva. Ahí caen BMAD y OpenSpec. Nivel tres, Spec-as-Source: el humano solo toca la spec y el código dice "generated, do not edit". Ahí está Tessl, todavía en beta.

Quedate con el nivel dos, porque es el ancla de lo que viene: BMAD es Spec-Anchored. La spec vive y evoluciona con el código. Esto conecta directo con la genealogía que vas a ver más adelante.

## [SLIDE 14 · #s-genealogia]

Quiero que quede claro que SDD no nació en 2025. Hereda de cuatro décadas de gente escribiendo algo verificable antes que el código.

La NASA hacía test-first en los sesenta. Meyer formalizó Design by Contract en el 86. Beck trajo TDD en el 99, North el BDD en 2003, Evans el Domain-Driven Design ese mismo año, después vino el Model-Driven Development y OpenAPI con el contrato de API en 2011. Y recién en 2025 aparece SDD con la spec completa, verificada por tests, IA y gates humanas. Cada generación subió la abstracción de qué se escribe primero.

Y lo lindo: cada herencia dejó una pieza concreta en la spec de hoy. El contrato de Design by Contract es la restricción. El Given/When/Then de BDD es el AC. El lenguaje ubicuo de DDD es el glosario. Los LLMs solo la hicieron viable a escala.

## [SLIDE 15 · #s-anatomia-spec]

¿Y qué es una spec, en concreto? No es un documento: es el conjunto de cinco piezas que elimina la ambigüedad. Cuatro salen de Especificar; la arquitectura, de Planificar.

Los requisitos son el qué: lo que el cliente necesita. Las restricciones son el qué no se rompe: condiciones siempre verdaderas, como un audit trail inmutable o respuesta menor a dos segundos. La arquitectura es el cómo: las decisiones técnicas. Los ACs son cómo verificamos, en formato Given/When/Then.

Y la quinta, que es la que se subestima: el glosario, el vocabulario compartido — la Ubiquitous Language de DDD. Un nombre único por concepto, de punta a punta. Sin él, el stakeholder dice "asistente", el dev escribe Supervisor, la IA usa Manager, la base tiene staff_user y el front muestra "Empleado": cinco nombres para la misma cosa. Y si no está en el glosario, la IA inventa uno.

## [SLIDE 16 · #s-ac-no-alcanza]

Un error común es creer que con los ACs alcanza. No alcanza. Mirá: requisito "el usuario puede buscar casos", más el AC "Given filtro fecha, When busco, Then menos de dos segundos". ¿Alcanza? No.

¿Qué falta? ¿Qué pasa si no hay resultados? Eso son más ACs, los edge cases. ¿Quién puede buscar? Eso es una restricción, RBAC, el permiso tr:search. ¿Va a la base o a un índice? Eso es arquitectura. ¿Cuántos resultados trae, pagina? Otra restricción, máximo cincuenta por página.

La conclusión es simple: el AC responde una pregunta; la spec responde todas. El AC es una rebanada, la spec es la torta. Y cada pregunta que queda sin responder es un hueco que la IA va a rellenar inventando.

## [SUB-DIVISOR · #div-part1-b]

Hasta acá vimos la filosofía: qué es SDD, por qué importa, cómo se estructura. Ahora bajemos de la filosofía a la herramienta concreta que la opera. Del SDD a BMAD.

## [SLIDE 17 · #div-part1-b]

*(narración pendiente)*

## [SLIDE 18 · #s-sdd-vs-bmad]

Primero, una distinción que no podemos perder. SDD es la filosofía: "escribí la spec primero, el código la cumple, la verificación es mecánica". No es una herramienta, es una forma de trabajar. BMAD es la herramienta: agentes de IA que generan, validan y mantienen las specs. BMAD no inventó SDD; lo hace más rápido.

La analogía que me gusta: SDD es "hay que tener planos antes de construir". BMAD es contratar un estudio de arquitectura —PM, arquitecto, ingeniero, diseñador— que te produce los planos, los revisa entre ellos y supervisa la obra.

Y una nota de transparencia: mostramos BMAD porque tenemos datos reales con él, no porque sea la única opción. SDD funciona con cualquier herramienta, o sin ninguna. Si BMAD desaparece mañana, SDD sigue válido.

## [SLIDE 19 · #s-que-es-bmad]

¿Qué es BMAD? Las siglas son Breakthrough Method for Agile AI-Driven Development. Es un framework para hacer SDD con un equipo de agentes que cubre el ciclo completo —de la idea a la retro, no solo escribir código.

En números: más de veintiún agentes en total, con unos diez en el core; más de cincuenta workflows; licencia MIT, cien por ciento open source, creado por Brian Madison; y agnóstico de IDE, corre en Claude Code, Cursor, VS Code, Windsurf.

¿Por qué lo elegimos? Porque trabajamos en dominio regulado y necesitamos trazabilidad de spec a código a test a auditoría. Por la elicitación avanzada, que saca requisitos que el cliente no sabía que tenía. Por los flujos para todo el SDLC, no solo dev. Por ser open source y agnóstico. Y sobre todo por Party Mode, la validación adversarial multi-ronda que encontró cincuenta y ocho problemas antes de la primera línea de código. En la comparativa, BMAD es el único que es Spec-Anchored, cubre todo el SDLC y es open source; Spec Kit de Microsoft y Kiro de Amazon son Spec-First.

## [SLIDE 20 · #s-equipo-bmad]

Veamos cómo se reparte ese equipo en las cuatro etapas de SDD. Los más de veintiún agentes y los más de cincuenta workflows caen todos en una de las cuatro, con una gate humana entre cada una.

En Especificar están Carson, Mary y John; el workflow clave es create-prd más party-mode, y el resultado es el PRD. En Planificar están Winston, Sally y Bob; create-architecture y create-story, con arquitectura y stories como salida. En Implementar están Amelia, Barry y Murat; dev-story y test-design, que producen código y tests. Y en Evolucionar están Quinn y Paige, con code-review de tres reviewers y la retrospectiva.

La idea de fondo: BMAD no inventó el ciclo de SDD, lo puebla con un equipo. Cada agente y cada workflow cae en una de las cuatro etapas.

## [SLIDE 21 · #s-artefactos]

¿Y esos artefactos qué forma tienen? Un vistazo a unos de ejemplo —no el doc entero, que son páginas.

El PRD es el qué: cincuenta y seis requisitos funcionales, veintiocho no funcionales, pedidos del ERP en EDI, recepción por escaneo, tiempos de escaneo menores a un segundo, listas menores a dos, logs inmutables por FSMA 204.

La arquitectura es el cómo: plugin Bizuit en .NET sobre SQL Server, SignalR, tablas con prefijo TR_, event-driven por escaneo, un outbox EDI con Polly y ocho reintentos, idempotencia por SHA256 del payload.

Y la story es la unidad: la 4.2.1, el buscador parcial, con su AC en Given/When/Then y tests T1 a T8 más dos E2E en Playwright. Tres niveles de artefacto, cada uno respondiendo una pregunta distinta y encadenándose con el siguiente.

## [SLIDE 22 · #s-caso-58]

¿SDD con BMAD funciona de verdad o es teoría linda? Un caso nuestro: un sistema de trazabilidad para una industria regulada —acá la mostramos como una planta de alimentos—, dominio regulado, cada acción tiene que ser auditable. Le pasamos a BMAD el insumo del relevamiento y lo dejamos trabajar tres días, sin escribir una sola línea de código.

El input fue humano: tres docs del cliente, cuarenta y una preguntas con sus respuestas, veintidós wireframes aprobados, una spec unificada. En el medio, tres días, cero líneas: agentes de PM, arquitectura y UX, veintidós rondas de Party Mode, cincuenta y ocho hallazgos corregidos, mil seiscientos treinta y tres tests BDD definidos. El output: cincuenta y seis requisitos funcionales, veintiocho no funcionales, once épicas, cincuenta y seis stories.

El número que importa es cincuenta y ocho. Son contradicciones, edge cases sin definir y ambigüedades que los agentes cazaron en la spec, antes de la primera línea. Es la curva de Boehm en números: cada uno habría costado diez dólares en el código o cien en producción — los pagamos a uno, en la spec. SDD no garantiza una spec perfecta; garantiza cazar el error temprano, barato, y sabiendo dónde.

## [SLIDE 23 · #s-flujo-bmad]

Veamos el flujo en la práctica. Una idea no se implementa de una. BMAD la lleva por una cadena de workflows —una por etapa de SDD— y vos revisás en cada salto. Y prestá atención a esto: recién en la etapa cinco se escribe código.

Etapa uno, Entender: arrancás con una idea vaga, brainstorming y research, y el gate es "¿ya se entiende el problema?". Dos, el PRD, con create-prd y party-mode; revisás el PRD. Tres, la arquitectura; la revisás. Cuatro, las stories: partís en épicas, con sus sprints, y en stories implementables; revisás cada una. Y cinco, recién ahí, el código, con dev-story y code-review; el PR se revisa contra la story.

Y algo central: cada artefacto vive en el control de código fuente. El PRD, la arquitectura y las stories se commitean al repo junto al código, versionados, con historia y diff. La regla de oro de SDD: todo cambio de comportamiento se hace primero en la spec. Primero actualizás la story, o el PRD, o la arquitectura, y recién después implementás. Nunca al revés. Así la spec sigue siendo la fuente de verdad y no envejece mientras el código se le escapa.

## [SLIDE 24 · #s-rama-corta-gate]

Tres matices para cerrar la Parte 1. El primero: no todo necesita la ceremonia completa. Para un hotfix, un bug de dos líneas o un cambio chico con alcance claro, está la rama corta: quick-dev, el agente Barry, que va de la idea al código en un solo flujo, sin PRD ni arquitectura formal. La ceremonia escala con el riesgo y el tamaño.

El segundo: el humano dispone en cada gate. Entre cada etapa hay un gate. BMAD propone —el PRD, la arquitectura, las stories— pero no avanza solo: vos aprobás. Party-mode es el equipo buscándose fallos a sí mismo antes de tu review. Y en cada gate podés lanzar además un adversarial review: un agente verifica la concordancia entre los tres niveles —que un cambio en una story no rompa la arquitectura ni el PRD, ni que un cambio de arquitectura invalide una story ya escrita. Eso mantiene spec, arquitectura y stories alineadas.

## [SLIDE 25 · #s-la-medida-justa]

El tercer matiz es nuestra opinión, después de usarlo. SDD hace falta exactamente cuando necesitás revisar una lista de criterios para saber si quedó bien, cuando cruza varias sesiones, cuando espera a alguien de afuera o toca algo que no se deshace. Y es demasiado pesado para lo chico: lo que pedís en una frase y, al terminar, sabés si quedó bien sin revisar una lista no necesita criterios ni arquitectura. Por eso son dos etapas. Al arrancar el producto se especifica entero con BMAD, una vez: documento de producto, arquitectura, épicos, historias. Después, historia por historia, con la medida justa: dos preguntas antes de tocar código. Una: ¿es algo chico? Lo decide el tamaño. Pensá en un combo. "Que muestre el nombre completo en vez de la sigla" es chico: va por camino corto, con el motivo en una línea y la lista de archivos; es la rama corta que acabás de ver. "Que traiga las opciones de la base y recuerde la última elección" no es chico: es historia, con criterios, pruebas con nombre y el plan aprobado antes. Si trabajás con una sesión coordinadora, el tamaño no lo decidís solo, y el arnés lo hace cumplir: sin camino corto ni historia no deja escribir código, y al pasar el tope de archivos cierra el camino corto y recomienda una historia. Y un cambio que cambia de dónde sale un dato o quién lo puede ver va por historia aunque sea chico, salvo que el dueño lo deje pasar con un click; ante la duda, historia. Dos: ¿quién aprueba? Lo decide el riesgo. Es riesgo alto si el cambio toca algo sensible del repo, como producción, una migración o seguridad, o si trae una decisión tuya o de tu organización; ante la duda, riesgo alto. Lo delicado lo aprobás siempre vos. Con riesgo normal, la sesión coordinadora —una sesión de agente que tu equipo puede usar para lo de rutina, no una persona— abre el camino corto y te avisa, y aprueba el plan sólo si la revisión automática dio "aprobado". Sin sesión coordinadora, eso también lo aprobás vos. El plan nunca se aprueba solo, y guardar es siempre un sí en la ventana de permiso, en los dos caminos. La especificación completa fue una vez, al arrancar; después, cada historia es su especificación. Es la medida justa. Y con esto cerramos los fundamentos.


# PARTE 2 · EL HARNESS DE TYCON

## [SLIDE 26 · El harness de TYCON]

Arrancamos la Parte 2. Pasamos de la *filosofía* (SDD) a la *máquina*: cómo hacemos que la IA cumpla esa disciplina sola, sin depender de que se acuerde.

## [SLIDE 27 · #s-speech]

Hoy un agente de IA escribe en minutos el código que antes llevaba horas, y resuelve las tareas sin que nadie le indique cada paso. Esa autonomía es una gran ventaja, pero tiene un costo.

Ya no hay que darle guías para cada lenguaje y framework: buenas prácticas de codificación en React o en .NET, cómo se manejan los errores o cómo se validan los datos que llegan al sistema. Tampoco hay que recordarle patrones de diseño, como separar responsabilidades, inyectar dependencias o mantener bajo el acoplamiento.

Pero el agente conoce las buenas prácticas y no siempre las aplica. Y hay algo que no puede saber por su cuenta: el proceso, las reglas y las decisiones de cada organización, porque los define ella. Por ejemplo, especificar antes de programar, escribir y correr las pruebas, mostrarle una maqueta a una persona antes de construir, o no cerrar un trabajo sin cumplir su definición de terminado. Aunque estén escritos en sus instrucciones, a veces los olvida o se saltea pasos, y no se puede depender de que el desarrollador se los recuerde siempre.

Así, cada equipo termina trabajando con sus agentes a su manera, y el cliente recibe una calidad distinta según el equipo que le tocó: hay que rehacer algo, o una entrega se atrasa.

Y el problema crece a medida que se les delega más: tareas más largas y varios agentes a la vez. Para el desarrollador, seguir todo lo que hacen se vuelve cada vez más difícil. Y cuanto menos se puede revisar lo que hacen, más necesario es un proceso que se cumpla aunque nadie esté mirando.

Para eso creamos TYCON Harness, un SDLC agéntico. Cubre el ciclo de vida completo del software, desde el requerimiento hasta la operación en producción. Y rodea a cada agente de IA con un arnés: le marca el camino, decide qué puede hacer y qué no, y lo frena cuando se equivoca.

El arnés lleva a cada agente por un proceso definido, paso por paso, y ningún paso se saltea en silencio. Todo arranca con un requerimiento: una funcionalidad nueva, un cambio o un error para corregir. El agente escribe una historia junto con quien lo pidió: qué se pide y qué tiene que cumplir. Lo hace con un método de especificación de requerimientos guiado por IA. La historia se valida y con ella se arma un plan. Si hay pantalla, el agente arma una maqueta, que se aprueba junto con el plan. El plan se aprueba antes de programar. Después el agente escribe las pruebas, antes que el código, y el arnés verifica ese orden. Antes de sumarse al resto, ese código y sus pruebas los revisan otros agentes, distintos del que los escribió y cada uno con sus propias reglas. Y antes de cerrar, se prueba funcionando y se compara con la maqueta aprobada. Las pruebas también se prueban: el arnés rompe el código a propósito y verifica que alguna falle.

Las aprobaciones no pesan todas igual. Lo que se puede deshacer puede aprobarlo un agente coordinador, si la organización lo habilita. Lo delicado lo aprueba siempre una persona: lo que el arnés reconoce como producción, datos o seguridad, y cualquier cambio que afloje un control.

Para un cambio chico, el proceso prevé un camino corto, con menos pasos. Para controlar el gasto, cada organización elige el modelo de IA de cada tarea y puede fijar el más caro que pueden usar los revisores. El sitio muestra cuánto consumió cada ejecución.

Una vez terminado, el trabajo sigue por el pipeline de integración y despliegue continuo. El arnés trae pipelines listos para algunas plataformas; para las demás, se suma al que ya tiene la organización. Ahí se construye, se vuelven a correr las pruebas y se despliega en un entorno de prueba. En los pipelines que trae el arnés, a producción se pasa sólo con la aprobación de una persona.

Y nada de esto depende de que el modelo no se olvide o de que el desarrollador se lo recuerde: los controles viven afuera del modelo. Por ejemplo, si un agente intenta cerrar una historia sin la evidencia de sus pruebas, el arnés lo frena en la máquina. Antes de que el trabajo se sume al código, el pipeline de integración continua verifica que la historia traiga la evidencia de sus pruebas y la constancia de quién la revisó. Si hace falta saltear un control, queda registrado y el responsable lo ve. Aflojar un control lo aprueba siempre una persona. Y cada noche, los controles del arnés se ponen a prueba con ejemplos armados para eso: lo que cada uno tiene que frenar y lo que tiene que dejar pasar.

Así, cada trabajo que pasa por el proceso queda con su historia, sus pruebas, qué revisores corrieron y quién aprobó lo delicado. Y lo que entra por el camino corto, o directamente por fuera del arnés, no se pierde: el sitio cuenta cuántos cambios entraron sin historia. Cuando un cliente pregunta cómo se trabaja con IA en su producto, todo queda registrado y se puede mostrar. Las historias, la evidencia de las pruebas y la constancia de los revisores quedan guardadas en los repositorios del propio proyecto.

Cada organización lo ajusta a su medida: sus reglas, sus revisores y quién aprueba qué.

Y el ciclo no termina ahí. Cada noche, TYCON Harness busca vulnerabilidades en los componentes de terceros que usa cada producto y avisa de cada una para que se decida; si se decide arreglarla, se crea una tarea para el equipo. También puede vigilar los errores de producción y dejar un diagnóstico listo. En ambos casos, decide el administrador. Además, aprende del trabajo de todos los días. Mira qué controles frenaron de más o dejaron pasar algo. Cuando un control frena trabajo que estaba bien, se corrige, se convierte en un aviso o se retira, con la aprobación del administrador. Así el control sigue siendo útil. Y mira cómo trabajan los desarrolladores con los agentes. Con eso propone mejoras a sus reglas y a su forma de trabajar. Ninguna se aplica sin que el administrador la apruebe.

Un administrador configura y sigue el SDLC desde un sitio web. El sitio lo instala cada organización en su propia infraestructura. Todo lo que se mide queda ahí, y es ella la que decide quién lo ve. Cada cambio de configuración queda registrado, con quién lo pidió. La organización decide si, antes de aplicarse, lo tiene que aprobar otra persona. Desde el sitio, el administrador define cómo trabaja el equipo, sigue y mide lo que pasa, y decide.

**Define.** Primero, lo que gobierna el trabajo: quién aprueba cada cosa y los revisores propios de la organización, con las reglas de la casa. Después, las personas y sus permisos, los repositorios y productos, qué modelo usa cada tipo de trabajo, y la tecnología de cada equipo con sus herramientas de prueba. También las integraciones: por dónde llegan los avisos, como Telegram, Slack, Teams o correo, y con qué herramienta se registran las horas, como Clockify o Solidtime. Y qué versión del arnés tiene cada máquina del equipo y cómo se actualiza.

**Sigue.** En cada producto, las historias en curso, paradas y bloqueadas, qué versión está en prueba y cuál en producción, las vulnerabilidades abiertas, y qué hace un producto que los otros no. Y cómo trabaja el agente: cada paso del proceso, con sus revisores y sus controles, y qué parte es del arnés y qué parte de la organización.

**Mide.** El trabajo de los agentes: en cada historia o cambio, cuánto duró, cuánto consumió, dónde se fue el tiempo, qué revisores corrieron y qué encontraron o frenaron los controles. La calidad: cuánto trabajo vuelve y por qué, cuántas vueltas de revisión lleva un cambio, la cobertura de lo que se tocó, si las pruebas detectan errores puestos a propósito y cuánto tardan en correr. Las estimaciones: cuánto se estimó cada parte de un producto y, si se registran las horas, cuánto llevó de verdad. Y el riesgo: los cambios que entraron sin historia y los productos que no tienen un pipeline a producción.

**Decide.** Cada mañana recibe el resultado de la revisión nocturna: vulnerabilidades en los componentes de terceros, errores de producción, controles que fallaron y trabajos que quedaron trabados antes de sumarse al código. Lo que decide arreglar se convierte en una tarea para el equipo. Aprueba o descarta las mejoras que el arnés propone a partir de cómo trabaja el equipo. Y controla al propio arnés: si cada control sigue frenando lo que tiene que frenar, si los revisores siguen encontrando lo que deben, y qué reglas nunca encontraron nada y se pueden retirar.

Con varios agentes trabajando a la vez, coordinarlos se vuelve un trabajo en sí mismo: saber lo que hace cada agente, lo que espera y lo que hay que decidir. Para eso, el sitio reúne las oficinas de todo el equipo. La máquina de cada desarrollador tiene la suya: una sala virtual donde sus agentes trabajan, cada uno en su escritorio. Cada desarrollador ve a todos sus agentes de un vistazo. Y un líder ve el trabajo de cada desarrollador: lo que avanza, lo que está trabado y lo que espera una decisión, sin tener que preguntarle a nadie. Al costado, un tablero muestra lo pendiente, lo que está en curso y lo terminado, y se arma solo: nadie tiene que cargarlo. Si alguien se desconecta, su oficina sigue mostrando lo último que hizo.

Funciona con los agentes de programación más usados, como Claude Code, Codex y Cursor. Cada equipo sigue con el agente que ya usa, y lo que pasa a ser igual para todos es el proceso. Soporta modelos de Anthropic, de OpenAI o de pesos abiertos a través de Ollama. Y no está atado a ningún lenguaje: cada organización lo configura para su propia tecnología.

Y es de código abierto: sin costo de licencia, y el código se puede revisar entero. Se puede empezar en una sola máquina, sin sitio, y sumar después el equipo, el sitio y la revisión nocturna.

Los agentes aportan la velocidad. TYCON Harness aporta el método, la calidad y el control. Juntos, hacen ingeniería de software con IA.

## [SLIDE 28 · #s-genio-amnesia]

Empecemos por entender el dolor, porque si no entendés el dolor, todo lo que viene parece burocracia.

Un LLM moderno es el programador más rápido que conocés. Escribe código, razona sobre arquitectura, encuentra bugs. Pero para el trabajo de equipo serio tiene tres defectos de fábrica.

Uno: olvida. Cada sesión arranca de cero. Las decisiones de ayer, las convenciones del repo, el bug que ya resolviste — todo se evapora cuando cerrás la ventana.

Dos: es inconsistente. Le das la misma instrucción dos veces y te da dos resultados distintos. A veces corre los tests, a veces 'infiere' que no hace falta. Se saltea pasos, hace cherry-pick de validaciones.

Y tres: declara 'listo' sin probar. Marca la tarea terminada con el build en verde, pero sin correr el flujo real. Es optimista por diseño.

Guardate esta frase, porque volvemos a ella al final: los LLMs son potentes pero olvidadizos e inconsistentes. El harness existe para mover el determinismo y la memoria fuera del LLM — a hooks, a scripts, a MCP servers — para que el resultado sea reproducible y no dependa de que el modelo se acuerde.

## [SLIDE 29 · #s-que-es-harness]

Entonces, ¿qué es un harness? Esta es la pieza que le da sentido a todo lo demás.

El harness es la capa que controla qué puede y qué no puede hacer un LLM. El modelo solo propone — texto y pedidos de tools. El harness decide qué se ejecuta de verdad. El modelo propone; el harness dispone.

La idea central: el LLM por sí solo no puede tocar un archivo, no puede correr un comando, no puede acordarse de nada. Todo lo que 'hace' pasa por el harness, que media cada acción y puede permitirla, bloquearla o modificarla.

Técnicamente corre el loop agéntico — el ciclo propone, ejecuta, observa — pero sobre todo es el punto de control: media cada tool call, aplica permisos, sandboxing, y dispara hooks que pueden bloquear una acción con un exit 2. Claude Code es un harness. Cursor, Windsurf y el Claude Agent SDK son otros.

¿De dónde viene la palabra? Un arnés encauza y dirige una fuerza potente — la dejás trabajar, pero no hacer cualquier cosa. El modelo es el caballo, la fuerza bruta; el harness es el arnés que la controla.

Y el puente a TYCON: el harness es configurable, vía las siete primitivas más los permisos. Cada equipo define cuánto y cómo controla al LLM. Entonces 'el harness TYCON' no es un harness aparte: es Claude Code configurado por el equipo para controlar el modelo con sus reglas — guías, skills, advisors, hooks, permisos.

## [DIVISOR · Las 7 primitivas]

Dijimos que el harness es configurable vía siete primitivas. Veámoslas. Son las piezas configurables del harness — los siete ladrillos básicos que da Claude Code. Para cada una, una analogía, porque la repetición del patrón es lo que enseña.

## [SLIDE 30 · #s-divisor-primitivas]

Primer acto: **las 7 primitivas** que te da Claude Code —los ladrillos con los que se arma el harness.

## [SLIDE 31 · #s-7-primitivas]

Acá están las siete, de un saque.

La primera, CLAUDE.md: el manual de la pared. Instrucciones que el agente lee solo al arrancar. Pero vive en la ventana de contexto: si se cierra, se pierde.

La segunda, skill: la receta ya probada. Una capacidad empaquetada que llamás con barra-nombre. Capturás un workflow una vez y lo ejecutás igual siempre.

La tercera, subagente: el becario con escritorio vacío. Una instancia fresca, contexto limpio, tools acotadas. Least-privilege: un auditor solo lee.

La cuarta, hook: los reflejos. Un script determinístico — no el LLM — que el harness dispara ante un evento. Siempre corre igual, y no se olvida.

La quinta, MCP server: el enchufe estándar, el USB. Un proceso externo que le expone tools y datos al agente, y que deja que la memoria sobreviva al cierre de la sesión.

La sexta, plugin: el combo. Skills, hooks y MCP juntos en una caja. Ojo con esto: TYCON usa plugins de terceros, pero distribuye su propio harness por git, no empaquetado todavía.

Y la séptima, el loop: el robot aspiradora. Le decís al harness que repita un ciclo hasta cumplir un objetivo, sin empujarlo en cada vuelta.

No voy a leer cada una entera. Las dos que sostienen todo el harness — el hook y el loop — las miramos de cerca en la próxima.

## [SLIDE 32 · #s-hook-loop]

De las siete, hay dos que son el corazón de lo que viene.

El hook es el corazón del harness. ¿Por qué? Porque saca el determinismo del LLM. Toda regla que 'el agente tiene que acordarse' es frágil. Un hook la vuelve ley física. Es un comando shell en settings.json, disparado por un evento — PreToolUse, Stop, lo que sea. Recibe JSON por stdin y responde por exit code. Y acá está la clave: un exit 2 en PreToolUse bloquea la acción. No la sugiere, la frena.

La segunda es el loop autónomo de autocorrección — y esto ya es verde, esto es lo que TYCON construye encima de la primitiva. Un Stop-hook, prendido por default, no deja terminar el turno mientras un check esté en rojo: build, tests, advisors, DoD. Fuerza el ciclo test, fix, re-test hasta que queda verde. ¿Te acordás del defecto número tres, declarar 'listo' sin probar? Esto lo cura directamente.

Y fijate el código de color que vamos a usar de acá en adelante: verde es lo que TYCON construye sobre la primitiva; azul es la primitiva base de Claude Code; violeta es SDD, la disciplina de la Parte 1.

## [DIVISOR · El harness TYCON: la maquinaria]

Ya tenés las siete primitivas. Ahora veamos las piezas concretas que TYCON construye encima — la maquinaria.

De acá en adelante cada pieza tiene dos capas: la capa azul, que es la primitiva universal de Claude Code; y la capa verde, que es lo que el equipo construye encima para resolver un dolor concreto.

## [SLIDE 33 · #s-divisor-maquinaria]

Segundo acto: **el harness TYCON** —la maquinaria que TYCON construye sobre esas primitivas.

## [SLIDE 34 · #s-componentes]

Acá está toda la maquinaria en una mirada, y quiero que veas el patrón, no que memorices la grilla.

Fijate el badge en cada tarjeta: ata cada construcción de TYCON a la primitiva de la que sale. Engram es un MCP, la primitiva cinco — memoria persistente por proyecto. Las guías son un CLAUDE.md de equipo, la primitiva uno. El formato de historia es una instrucción estructurada. El pipeline, marcado con estrella, es un skill. Los advisors son subagentes. Los hooks son hooks. Codegraph es otro MCP. Y el loop de autocorrección es la primitiva siete.

El mensaje es el patrón: cada pieza concreta del harness TYCON es una primitiva aplicada a un dolor real. Verde es lo que el equipo construye. Y notá una cosa sobre el formato de historia: el antipatrón maestro es codear antes de tenerla 'ready' — eso solo es el origen del ochenta por ciento de los problemas. Volvemos a eso.

## [SLIDE 35 · #s-bmad-pipeline]

A BMAD ya lo conocés de la Parte 1. Acá lo único que importa es cómo se enchufa en el harness.

Recordá: BMAD es la herramienta que opera SDD — su equipo de agentes, Spec-Anchored. Bueno, el pipeline de TYCON, en su Step 2, invoca a BMAD para planificar e implementar la story.

La idea es esta: TYCON no reinventó cómo se implementa una story. Delega en BMAD, y construye sus guardrails — advisors, hooks, gates — encima. En Claude Code, los agentes de BMAD son skills; y corren aislados como subagentes. No re-explico qué es BMAD, eso ya lo vimos. El foco acá es: el Step 2 lo invoca, TYCON pone guardrails alrededor.

## [SLIDE 36 · #s-pipeline]

Esta es la estrella de la maquinaria: el pipeline. El skill que orquesta todo el ciclo de implementar una story — y que delega en BMAD.

Se lee de izquierda a derecha. El color del borde te dice el tipo de paso. Primero valida la story. Después invoca a BMAD. Ahí aparece el primer checkpoint humano, en azul: aprobás el plan. Después ejecuta. Llega al gate de advisors, en naranja — corren en paralelo. Segundo checkpoint humano: revisás, y solo hay fixes si hacen falta. Después el gate de DoD en runtime. Y finalmente commit-prep y cierre del work item en ADO.

Vos decidís en los checkpoints; el resto lo corre el pipeline solo. ¿Para qué todo esto? Para que implementar sea reproducible. El dolor que cura: el LLM se salteaba advisors, cherry-pickeaba, declaraba 'done' sin correr los E2E.

El detalle Step 0 a 9 está en el apéndice, si quieren ir al grano fino.

## [SLIDE 37 · #s-verifica-mecanicamente]

Hay un detalle del pipeline que es la esencia de toda la filosofía del harness: el sistema verifica mecánicamente, no le cree al modelo.

Dos piezas. Una: es un guion del arnés el que decide qué advisors correr. No se deja a criterio del modelo, que cherry-pickea o se saltea pasos. Dos: un hook registra las invocaciones reales de advisors. No confía en que el LLM diga 'ya los corrí todos': un script cuenta que se hayan ejecutado todos.

¿Por qué existe esta regla? Por un incidente real. Una vez el modelo corrió solo algunos de los advisors que correspondían, salteó el resto, y no avisó. Se notó de casualidad. Por eso ahora un script cuenta mecánicamente que se ejecuten todos. Esto es el determinismo fuera del LLM, hecho concreto.

El catálogo completo de los más de veinticinco advisors está en el apéndice.

## [SLIDE 38 · #s-ciclo-automatizado]

Y este es el remate de la maquinaria. El harness no automatiza una tarea suelta: automatiza el ciclo completo, y se controla solo en el camino.

Mirá el flujo. Uno: especificar requerimientos — la historia validada. Dos, y acá aprueba el humano: planificar, plan y arquitectura. Tres: codificar, el dev-agent implementa contra esa story. Cuatro: probar en serio — unitarias, integración, y E2E real con Playwright, no mocks que mienten. Cinco, y este es el bucle: iterar hasta que pase. Si algo rompe, el harness vuelve, corrige y re-testea — re-corre los gates de build, advisors y DoD hasta que pasan. Y seis, segundo checkpoint humano: el gate de completitud, que no cierra hasta que cada AC tiene evidencia.

Y transversal, corriendo todo el tiempo: el control del ciclo de vida y de las horas — estado que persiste entre sesiones, más el registro automático de horas.

La frase para llevarse: el humano aprueba en dos puntos, el plan y el resultado. Todo lo del medio — codificar, testear, encontrar el bug, arreglarlo, re-testear — lo corre el harness, y no dice 'listo' hasta que los gates pasan y la historia está completa.

## [DIVISOR · La historia]

Ahora, una pieza que merece su propio acto. La historia.

En el grid de la maquinaria la viste como una primitiva entre muchas. Pero no es una pieza más del harness: es LA pieza. Todo el harness entero existe para producir, validar y ejecutar una de estas. Sin la story bien escrita, el pipeline orquesta sobre el vacío, los advisors no tienen contra qué medir, y la DoD no sabe qué verificar.

## [SLIDE 39 · #s-divisor-story]

Tercer acto: **la historia** —el contrato sobre el que gira todo el harness.

## [SLIDE 40 · #s-story-que-es]

¿Qué es, concretamente? Es el formato de story que TYCON le impone a BMAD: bloques fijos que un agente sabe leer y ejecutar sin preguntar. En azul, la estructura de BMAD. En verde, el checklist de calidad que sumó TYCON: anclaje a código real, verificabilidad, anti-reinvención, prevención de desastres.

¿Qué problema resuelve? Le decís a la IA 'implementá la HU-01: como cliente quiero iniciar mi compra en la caja'. Y la IA te hace veinte preguntas antes de empezar — o peor, las asume mal. ¿Dónde guardo la venta? ¿Qué tabla? ¿Hace falta login? ¿Qué pasa si ya hay una venta en curso? ¿Devuelvo el objeto o el id? Una buena historia tiene todas esas respuestas adentro. Es el mínimo viable de información: si falta un bloque, la IA inventa; si sobra, se confunde.

La analogía: es a un agente IA lo que una receta de cocina detallada es a un cocinero que recién entra a tu cocina. 'Tres huevos Large, doscientos gramos de harina cero-cero-cero-cero — no la triple cero —, batir cuatro minutos a velocidad seis, en cuenco de vidrio, no metal.' Cuando una variable importa, se especifica; cuando no, se omite. Y el cocinero ejecuta sin preguntar.

Ojo: no es para todo. Un spike de una hora, un hotfix obvio, o cuando todavía no sabés qué querés — eso primero es brainstorm, no una historia.

## [SLIDE 41 · #s-story-anatomia]

La anatomía: son siete secciones, en un solo archivo, en orden. BMAD pone la estructura, TYCON apila la calidad.

Uno, frontmatter: la ficha técnica — id, status, sprint, el scope firmado. Dos, la story en formato 'como X quiero Y para Z': el porqué de negocio en una frase. Tres, los Acceptance Criteria: Given/When/Then verificables, sin 'interpretá vos'. Cuatro, ya en verde, la tabla de tests: cada AC atado a un test concreto, E2E obligatoria si toca UI — esto mata el 'ya lo probé'. Cinco, tasks y dependencias: el plan ordenado. Seis, y este es el corazón, las Dev Notes: qué existe hoy, el patrón de referencia verificado para que no invente, la delta, lo que NO hay que hacer, la salvaguarda de base de datos. Y siete, el Dev Agent Record, que se completa después: la evidencia de lo realmente hecho.

Y una cosa importante: números, no adjetivos. Tres a siete ACs por story — si tenés menos de tres, quizá no necesitás una story; si tenés más de siete, partila. Seis a doce pasos de plan. Uno a tres días de implementación. Más del ochenta por ciento de cobertura en archivos nuevos.

## [SLIDE 42 · #s-story-antipatrones]

Los antipatrones tienen nombre propio, porque nombrarlos los vuelve detectables.

La catch-all story: una sola story que abarca todo el flujo, treinta-y-pico de ACs, no entra en un sprint. Los ACs vagos: 'el sistema debe funcionar bien' — 'bien' no tiene definición. Los files vagos: 'algunos archivos de la carpeta de pedidos', y la IA improvisa el path. Los tests sin nombre: 'algunos edge cases', y termina escribiendo menos tests de los que prometió. El skip DoD: '(no aplica esta vez)', y vuelve el 'está listo… ah, falta el lint'. Y las notas panfleto: 'implementar con buenas prácticas', cero información accionable.

Pero el grande, el antipatrón maestro, el que explica el ochenta por ciento de los problemas: implementar antes de que la story esté 'ready'. La regla es simple — la story primero, el código después. Si en medio aparece algo nuevo, se actualiza la story, y recién ahí se sigue.

Y no confiás en acordarte: el validador de historias la chequea automáticamente antes de dejarte codear. La disciplina la hace cumplir el advisor, no tu memoria. ¿Da trabajo? Al principio sí, pero la curva baja rápido: la story uno te lleva una hora, la cinco media hora, la veinte quince minutos, sin pensar. Eso sí: funciona si lo seguís. A medias, genera más fricción que la que ahorra.

## [SLIDE 43 · #s-dod]

Y adentro de la story vive la Definition of Done. La idea de fondo: build verde no alcanza.

Pensá en cómo responde la gente '¿está listo?'. Cinco respuestas-trampa: 'sí, anda en mi máquina'; 'está, falta el lint'; 'lo subí pero los tests no pasan todavía'; 'funciona, faltan los tests pero ya los hago'; 'lo tengo, pero no probé el endpoint con curl'. Cada uno entiende 'listo' distinto. El DoD es la lista explícita y verificable que lo define igual para todos.

Hay dos niveles: el DoD del proyecto, en la raíz, que aplica a todas las stories — build, lint, tests, sin datos sensibles en logs. Y el DoD de la story, dentro de la historia, con los items específicos de ese trabajo, como el smoke curl de ese endpoint puntual.

La regla de oro para escribir cada item: '¿un script podría verificar esto?'. Si la respuesta es no, reformulalo. 'Código de calidad' no es verificable. 'Eslint clean, cero errores' sí lo es.

Y el harness lo valida en los dos extremos: al construir la story, el validador de historias chequea que cada item sea verificable y te rebota los 'código de calidad'. Al terminar, un revisor los corre de verdad — curl real más E2E — antes de dejarte pasar a done. Porque un DoD ideal que nadie cumple es teatro: mejor uno chico que se respete. Y hay una pieza más, para el humano que prueba: de cada story el pipeline genera una guía de QA en HTML, derivada de los ACs — una tarjeta por criterio, con los pasos escritos en lenguaje de tester, no en el texto técnico del criterio, y con el estado real de qué se verificó corriendo la app. Si falta, o quedó más vieja que la story, el pre-commit te lo avisa.

## [DIVISOR · El marco SDD → BMAD → TYCON]

Llegamos a la síntesis. Y ojo, no es una definición nueva — es ordenar todo lo que ya vimos.

El harness no salió de la nada. Instancia un paradigma, a través de un framework. Veamos cómo encajan las tres capas, como muñecas rusas.

## [SLIDE 44 · #s-divisor-marco]

Cuarto acto: **el marco** —SDD, BMAD y el harness, anidados como muñecas rusas.

## [SLIDE 45 · #s-marco]

Tres capas de especificidad creciente. No son rivales.

La más amplia, en violeta, es SDD: la disciplina. El spec manda. Specify, plan, tasks, implement, con el spec siempre autoritativo. Adentro de SDD está BMAD, en azul: el método. Spec-Anchored, con personas — Mary, Winston, Amelia — y workflows que hacen HALT en cada paso. Pero BMAD asume un operador disciplinado que conduce. Y adentro de BMAD está el harness TYCON, en verde: la implementación. Pipeline, advisors, hooks, MCP, guardrails, DoD gate. Calidad de entrega a cliente.

O sea: el harness TYCON es UNA implementación posible de BMAD, que a su vez es UNA realización posible de SDD.

Y el insight del marco, la frase para llevarse: SDD dice la disciplina. BMAD la operacionaliza, pero asume un operador disciplinado. El harness TYCON deja de asumir eso: la baja a código.

## [SLIDE 46 · #s-matriz]

Misma fase, tres responsables. SDD manda, BMAD ejecuta, TYCON blinda. Se lee de izquierda — el paradigma — a derecha — la implementación concreta.

En el PRD, SDD pide el 'qué'; BMAD lo realiza con create-prd; TYCON le agrega el informe de validación y el control del alcance firmado. En arquitectura, el 'cómo': BMAD con create-architecture de Winston; TYCON con las guías de stack y el revisor de patrones hermanos. En stories, BMAD con create-story; TYCON con el formato de historia, su validador y el work item de ADO. Y en validate, BMAD con los tests declarados; TYCON con el DoD runtime gate.

Pero quiero que mires la fila resaltada: la review adversarial. Esto resume todo el marco. SDD la exige — dos veces, de hecho. BMAD la ofrece, como un skill manual que vos disparás. Y el harness TYCON la vuelve automática: más de veinticinco subagentes con tools acotadas y reglas con IDs estables. De 'exigida' a 'ofrecida' a 'puesta en código'. Esa es la progresión que define a TYCON.

La matriz completa, por fase, está en el apéndice.

## [SLIDE 47 · #s-escalera]

Y la otra cara del marco: el proceso está gated. Entre fase y fase hay un candado. Pero son de dos naturalezas distintas, dos bandas.

La banda uno son los gates que define SDD. Protegen que construyas lo correcto — sobre los artefactos, antes de tocar código. Que el spec esté completo, sin ambigüedad, testable. Validar spec, validar plan, con sign-off humano. La consistencia cross-artefacto, que es el gate central de SDD. Y que la implementación cumpla los ACs.

La banda dos son los gates que agrega el harness TYCON. Protegen que entregues bien — build, runtime, entrega a cliente. Esto SDD como paradigma no lo cubre. El build-gate. La adversarial de código con los advisors en paralelo. La aprobación humana. El DoD runtime, curl más E2E. El consentimiento de commit. El merge a main.

Y cruzando las dos bandas, el gate transversal: el control del alcance firmado. No es un escalón — vigila todo. En cualquier punto, si un cambio toca algo firmado por el cliente, se frena hasta tener un Change Request aprobado.

La idea central, explícita: SDD y BMAD confían en que el operador respete los gates. El harness TYCON no confía: los hace cumplir, con hooks y subagentes. Determinismo fuera del LLM. Y cada candado de la banda dos nació de un incidente real — alguien que salteó un paso 'para ir más rápido' y rompió algo.

## [DIVISOR · El ciclo completo]

Antes de instalar nada, el ciclo entero. Hasta acá vimos el lado del dev: la story y el pipeline. ¿Qué pasa después del commit?

## [SLIDE 48 · #s-divisor-ciclo]

**El ciclo completo**: del pedido a producción, y de vuelta.

## [SLIDE 49 · #s-ciclo]

Ocho estaciones: story, pipeline, commit, pull request con su portón, staging, producción, la noche y la vuelta. Las azules son las que decide una persona; las naranjas, controles que no se saltean.

Y la pregunta que importa: ¿quién decide qué? Hay cosas que decidís siempre vos: los hallazgos críticos de los revisores, y un criterio que ninguna prueba puede correr —el agente nunca se lo aprueba a sí mismo—. El commit y el push también: antes de guardar, el agente pregunta "¿guardo?" en el cuadro de opciones, y guarda con tu click o con un "Aprobado" escrito; si tu pestaña pide permisos, el sí va en la ventana de permiso. El plan lo aprueba siempre alguien antes de programar: con riesgo normal, la sesión coordinadora, sólo si la revisión automática dio "aprobado"; con riesgo alto, vos. Abrir un camino corto es igual: con riesgo normal lo abre la sesión coordinadora, hasta su tope; con riesgo alto, vos, hasta el tope del camino corto. Los topes los configura cada organización; por defecto, 5 y 8. Al pasar el tope, el arnés lo cierra y recomienda una historia; si igual querés seguir por camino corto, lo pedís vos con un click aparte, que queda anotado. Si el cambio tiene pantalla, en los dos caminos se aprueba una maqueta antes de construir, y lo construido se valida contra ella. Y hay cosas que no decide nadie a mano: qué revisores corren lo calcula un script, y en una historia el primer archivo de código se frena si antes no se tocó una prueba.

## [SLIDE 50 · #s-porton-despliegue]

Después del commit, tres piezas.

El portón corre en el servidor, sobre el pull request, aunque el cambio venga de otra máquina o de la web. Una story que se cierra tiene que traer su evidencia, la constancia de los revisores y el registro de autoría: quién la implementó y quiénes la revisaron. Quien implementó no puede figurar como revisor. ¿Por qué existe? Porque una auditoría encontró decenas de pipelines de CI y ninguno corría un control del arnés.

El despliegue: staging se actualiza solo con cada merge, con prueba de humo. Producción va en una corrida aparte, que aprueba una persona y que vence si nadie la toca. Y un freno de retroceso no deja instalar una versión más vieja que la que hay. Ojo con esto: «la corrida salió bien» habla de staging. Antes de decir que está en producción, se mira el paso de producción.

Y el freno de producción: para consultar una base de producción hay una sola puerta, y cada sentencia abre un cuadro que aprueba una persona. Todo otro camino está cerrado. Hoy es de Mac.

## [SLIDE 51 · #s-noche-vuelta]

La noche avisa, no frena: dependencias, el banco de controles, el examen de revisores, las métricas, los pull requests trabados y el vigilante de producción, que está publicado y apagado de fábrica. Todo termina en un solo resumen al día, aunque no haya novedades, porque «no hay nada» y «no llegó» no pueden verse igual.

La vuelta: un incidente se vuelve regla con su ID, la regla la mira un revisor o la hace cumplir un freno, y entra al banco como caso de prueba. Nada entra al arnés sin su caso de prueba.

Y el tablero no miente: «no medido» es gris, nunca verde ni cero; ningún número sin su denominador; y un dato viejo se pinta gris y se le calla el número.

Y además del tablero, la vista de corridas: una fila por cada corrida del pipeline, de todas las máquinas del equipo — cuánto tardó cada paso, cuánto consumió, cuántos agentes y vueltas, qué control frenó, cuánto costó cada revisor y el código que tocó. Cada máquina sube sus corridas a un almacenamiento privado con una llave que sólo escribe; como ahí viaja la conversación, la vista no se publica: se arma en la máquina de quien tiene permiso.

El ciclo en una frase: la story dice qué; el pipeline lo construye y lo prueba; el portón no deja cerrar sin evidencia; producción la aprueba una persona; la noche avisa; y cada incidente vuelve como regla.

## [DIVISOR · Ponerlo a andar]

Último tramo. ¿Y cómo se pone todo esto a andar en tu máquina?

Spoiler: un solo paso de setup, y después le hablás en lenguaje natural. No hay comandos que memorizar.

## [SLIDE 52 · #s-divisor-andar]

Último acto: **ponerlo a andar** —cómo se instala una vez y cómo se invoca.

## [SLIDE 53 · #s-setup]

Dos pasos, y listo.

Paso uno, configurar la máquina, una sola vez. Y antes que nada, lo más importante: si ya usás el arnés, no hacés nada — se actualiza solo al abrir cada sesión. Lo que sigue es para una máquina nueva, y hay dos casos. El primero, tu primera vez con el harness: el arnés es código abierto, vive en un repo público de GitHub, y se instala sin Claude. Instalás Node 24, abrís la terminal y escribís una sola línea, la misma en Windows, Mac y Linux: npx, arroba tyconsa barra harness, arroba latest. Te hace cuatro preguntas cortas — para quién es, qué perfil, qué integraciones y si usás el paquete del stack —, te muestra el plan y espera tu sí. Esa línea baja el arnés como archivos — sin git, sin clon, sin cuenta de GitHub — a la carpeta punto-tycon barra harness. Y si preferís que te guíen, está la alternativa más fácil: abrís las instrucciones de tu sistema — Windows, Mac o Linux —, copiás el bloque de la parte uno y lo pegás en Claude Code, que te da la misma línea y verifica que quedó bien. No es un servicio remoto: son archivos en tu disco. El segundo caso: ya venís usando el harness y lo que querés es sumarle Codex. No repetís la instalación: iniciás sesión en codex, prendés la integración codex con dos comandos del arnés, y aprobás los hooks con barra hooks en una sesión de codex. Está en la parte dos de las mismas instrucciones, y en el INSTALL, sección Lado Codex. Desde ahí se mantiene solo, igual que el resto.

Paso dos, invocarlo, en cada story: no hay comando. Le decís en lenguaje natural 'implementemos la historia specs/story-2-3.md'. Y el agente detecta que tiene que arrancar el pipeline — valida, plan de BMAD, tu aprobación, ejecuta, advisors, DoD gate, commit-prep. Vos solo decidís en los checkpoints.

Y sobre dónde vive cada cosa: todo es local, no hay servidor central. El arnés — guías, skills, advisors, hooks — vive en punto-tycon barra harness, y en punto-claude hay un enlace a esa misma carpeta. Se actualiza solo al abrir cada sesión: con el perfil del equipo de TYCON aplica la versión nueva sola; sin perfil, de fábrica, avisa y espera a que se lo pidas. Así no divergen entre devs. Y una organización le suma lo suyo — sus skills, sus revisores, su configuración — en la capa del equipo: un repo propio. Quien administra la da de alta con la misma línea npx y la opción audience org, que arma el repo del perfil con sus tres archivos. Todo lo que se personaliza se configura desde la pestaña Configuración del sitio de la organización, sólo para los que mantienen: valida con los mismos lectores y cada cambio entra por un pedido revisado; mientras el sitio no está desplegado, cada cambio es un pedido al repo que corresponde, y una página local, harness team-config, muestra cómo está, de sólo lectura. Cada dev instala con npx y la opción team con el repo del perfil. El mapa del arnés lo muestra entero. En tu carpeta punto-claude viven los hooks y los permisos, y el CLAUDE punto md global, al que el arnés le agrega una línea que carga el índice de guías en cada sesión. Las skills y los advisors quedan como carpetas con un enlace por cada uno. El estado del arnés depende de la máquina: en una instalación nueva con Claude Code es una carpeta real, punto-claude barra punto-tycon-pipeline; en una máquina mudada desde el clon vive en punto-tycon barra state, y en punto-claude queda un enlace a esa carpeta. En punto-tycon están también la configuración de la máquina y la versión anterior, para volver atrás. Las líneas de instalación son sólo para una máquina nueva; si tu equipo tiene su propia capa, se suma la opción team con el repo del equipo, y las integraciones las decide su perfil. Y por proyecto, en la raíz de cada repo: punto-engram, que es versionada y viaja con el repo; punto-codegraph, que es gitignored y se regenera sola; y punto-tycon. Y si tu equipo activó el lado Codex, hay una carpeta más: punto-codex. Ahí el instalador deposita, generado desde el lado canónico, todo lo que el arnés necesita bajo Codex — los mismos hooks, los mismos skills, los advisors traducidos y el espejo de las reglas globales. Esa parte no la tocás nunca: se edita el canónico, no la copia. Del lado Claude nada se movió; Codex es un destino más. Un solo paso queda manual, porque Codex lo exige por seguridad propia: la primera vez abrís una sesión de codex, tipeás barra hooks y aprobás. Sin eso los hooks no corren — y no avisan. Y si algún día el instalador te grita TRUST, es lo mismo de nuevo: un hook cambió y hay que re-aprobar. Y una cosa más, porque es la duda natural: el pipeline corre igual en las dos herramientas. Los advisors se lanzan en paralelo también bajo Codex, como subagentes nativos — la paridad se probó plantando un bug a propósito, y las dos lo encontraron en el mismo archivo y la misma línea. Lo único que no se imitó es la reanudación: si un pase adversarial se corta a mitad bajo Codex, se relanza de cero en vez de retomar.

Una última, para no confundir: engram, el MCP, no es lo mismo que la auto-memoria nativa de Claude Code. Son dos memorias distintas que conviven.

Y con eso cerramos la Parte 2: el harness de TYCON, de punta a punta.


# PARTE 3 · BIZUIT EXTENSIONS

## [SLIDE 54 · #divisor-parte3]

*(narración pendiente)*

## [SLIDE 55 · #s-bz-quees]

Si te llevás una sola idea de toda esta parte, que sea esta: todo lo que construimos es un Form o un Plugin. Nada más. Bizuit Extensions es la plataforma que te deja agregar interfaz frontend —los Forms— y lógica backend —los Plugins— a Bizuit BPM sin rebuildear el producto base. Vía carga dinámica. Cada cliente suma su propia interfaz y su propia lógica sin tocar ni redeployar el producto. Y todo el resto del framework —la Runtime App, el SDK, el Backend Host, el Webhook— existe solamente para una cosa: cargar esos Forms y Plugins, autenticarlos y conectarlos a Bizuit. Es la plataforma que los hostea, nada más.

## [SLIDE 56 · #s-bz-amano]

Acá está el problema que el framework resuelve, y te lo pongo en dos columnas. Mirá la columna roja: todo eso es lo que tendrías que escribir a mano si armaras un Form o un Plugin desde cero. Un Form a mano: routing, autenticación, contexto de usuario, pipeline de deploy, versionado, rollback, headers de seguridad, embedding en iframe, manejar tres ambientes. Un Plugin a mano: autorización, transacciones con rollback, anti inyección SQL, rate limiting, logging, audit, documentación de la API. Una docena de cosas. Con Extensions no escribís nada de esa columna. Cero. Ya está escrito y probado en los plugins que corren en producción. Vos abrís el repo y escribís tu lógica de negocio. El día uno empieza en el negocio, no en la infraestructura. Y fijate las metas medibles abajo: menos de treinta minutos para publicar un form nuevo, menos de un minuto para hacer rollback, y un target de noventa y nueve y medio por ciento de uptime.

## [SLIDE 57 · #s-bz-porstack]

Volvamos un segundo sobre el porqué del stack, porque no quiero que suene a que Bizuit es obligatorio. No lo es. SDD, BMAD y la línea de montaje corren sobre cualquier tecnología. Elegimos Bizuit por dos motivos que se multiplican. El primero es el producto, que ya lo viste: trae la plomería resuelta. El segundo es el proceso, y es más sutil: es el stack donde el harness está más filoso. ¿Por qué? Porque buena parte de los advisors son condicionales. Se disparan solo cuando el diff toca código Bizuit, y ya tienen cargado el conocimiento del framework. Por ejemplo, el sibling pattern reviewer ancla cada story a patrones que ya fueron verificados en los plugins hermanos del ecosistema — los tres plugins de producción que vinieron antes. Y ojo con esto: los advisors no escriben tu código. Lo revisan contra lo que ya se aprendió. Por eso acelera de verdad: no reinventás un patrón que un hermano ya resolvió, ni repetís un error que el harness ya documentó como regla.

## [SLIDE 58 · #s-bz-piezas]

Acá tenés la anatomía del framework, las seis piezas. No las memorices, quedate con el modelo mental de quién hace qué. El Form es la cara: un bundle de TypeScript y React compilado a un archivo punto js, la interfaz que ve el usuario, y habla con el backend solo a través del SDK. La Runtime App es el proxy: una app Next.js que ejecuta los Forms y proxea todo al backend, aplicando seguridad. El SDK es el cinturón: un paquete de npm que te da auth, procesos, datos, tareas, y propaga el token como Bearer en cada llamada. El Plugin es el músculo: una DLL de .NET que implementa la interfaz IBackendPlugin, con su propia base de datos. El Backend Host es el motor: una API de .NET 9 que carga los plugins por reflection y valida el JWT. Y el Webhook es la entrada push: un endpoint público que recibe eventos de afuera y valida con HMAC. Seis piezas, seis roles. Y Bizuit es siempre el origen y el destino del contexto.

## [SLIDE 59 · #s-bz-mapa]

Ahora veamos cómo se hablan, que es el mapa mental. Hay dos caminos distintos. El primero es el camino del usuario, el request normal. De arriba hacia abajo: el usuario está en Bizuit BPM, que embebe el Form en un iframe y le pasa el token bz-auth; el Form usa el SDK, que manda llamadas tipadas con el Bearer; eso pasa por la Runtime App, que hace de proxy aplicando seguridad; y llega al Backend Host, que carga el Plugin y lo ejecuta. Cinco saltos. El segundo camino es el del evento externo, el push. Y este es distinto: entra por otra puerta. Un sistema externo, por ejemplo Twilio, golpea el Webhook; el Webhook valida la firma HMAC; y de ahí va al Plugin, al handler suscripto. Tres saltos, sin sesión de usuario, sin Form. Por eso el Webhook valida HMAC en vez de JWT. La frase para llevarse: el Form se ve, el SDK habla, la Runtime App intermedia, el Host carga, el Plugin ejecuta, el Webhook recibe.

## [SLIDE 60 · #s-bz-seguridad]

Vamos a la arquitectura por dentro, sin perdernos en el detalle. Hay tres decisiones de seguridad que cosen todo el sistema, y cada una resuelve un problema distinto. La primera: el proxy, el patrón BFF. El Form nunca toca el backend directo. La Runtime App oculta el backend y las API keys del browser, normaliza el header de auth en un solo lugar, y centraliza la seguridad del iframe. La segunda: el exchange de token. Esto traduce la sesión del BPM a un JWT: el backend descifra el bz-auth, llama al Dashboard, valida los roles, y emite un JWT que llevan todas las requests siguientes. Y la tercera: el HMAC, para los eventos push que entran sin sesión. Un secreto compartido prueba origen e integridad del payload, y el backend valida la firma antes de procesar nada. El detalle fino —los siete pasos del flujo de auth, los cuatro mecanismos coexistiendo, el modelo de datos— queda en el apéndice. Acá lo que importa es el porqué de cada decisión.

## [SLIDE 61 · #s-bz-ciclo]

El ciclo de vida de una extensión es el mismo para Form y para Plugin: escribir, empaquetar en un ZIP, subir, cargar, marcar la versión activa, y rutear. Lo que cambia es cómo se carga cada uno y cuál es el flag de activa. El Form: escribís el index punto tsx, hacés el build que genera un form punto js liviano, lo empaquetás en ZIP, lo subís, el JavaScript entra a la tabla de versiones, y la versión activa es la que tiene la marca IsCurrent. La Runtime App hace polling cada diez segundos, importa dinámicamente y renderiza, todo sin reiniciar. El Plugin: una clase que implementa IBackendPlugin, lo empaquetás con el plugin.json, la DLL y las migraciones, lo subís, se valida, se migra, y el Host carga la DLL por reflection en un contexto aislado. Su versión activa es la que tiene la marca IsDefault. Mismo esqueleto; el Form es JavaScript en la base de datos, el Plugin es una DLL cargada por reflection.

## [SLIDE 62 · #s-bz-rollback]

Y acá está, para mí, uno de los argumentos más fuertes del framework: el rollback. En un stack tradicional, volver atrás un form roto es un re-deploy completo, con su ventana de release, su coordinación, su estrés. Acá es un flip de flag desde la interfaz. Sin tocar código, sin pipeline. Para un Form, cambiás el IsCurrent a la versión anterior, y es instantáneo, menos de un minuto. Para un Plugin, hacés flip del IsDefault a otra versión que ya subiste. Y esto cambia cómo trabajás, porque equivocarte sale barato. El miedo a romper producción deja de ser un freno. La tabla de abajo lo resume: customizar por cliente pasa de recompilar el core a subir un ZIP; publicar un form pasa de un deploy del producto a menos de treinta minutos; el aislamiento de fallos significa que un bug en un plugin ya no rompe a todos. Cada fila es un cuello de botella eliminado.

## [SLIDE 63 · #s-bz-manos]

Manos a la obra. Te propongo armar un Form y un Plugin a mano, de cero. Y quiero ser claro con el propósito: no es para que trabajes siempre así. Es para que lo hagas una vez, entiendas la anatomía por dentro, y después puedas revisar con criterio lo que te saca el pipeline. Son dos repos independientes, cada uno parte de su propio template, que es de solo lectura. El Form es frontend: el template bizuit-custom-form-sample, TypeScript y React que compilan a un bundle, y lo probás local con un dev punto html, sin necesidad de un servidor Bizuit. El Plugin es backend: el template bizuit-custom-plugin-sample, .NET que genera la DLL, y lo probás con el DevHost en el puerto cinco mil uno con Swagger. La nota que ancla todo esto: el componente, los endpoints, las queries que vas a escribir acá son exactamente lo que vas a ver salir del pipeline. Lo recorrés a mano ahora para saber qué estás aprobando después. Del template a tu repo es un botón: Use this template, creás tu repo, y el CI ya viene incluido.

## [SLIDE 64 · #s-bz-gotchas]

Estos son los ocho errores que más traban a un dev nuevo el primer día. No los voy a leer uno por uno, pero te muestro el mapa. Del lado del Form: el npm install va en la raíz, sí o sí, porque el build llama a esbuild desde ahí; el http-server va con el punto y desde la carpeta del form, o te da 404; para el dev punto html usás el fat bundle, porque el slim queda en blanco; y ojo con el export default y la doble convención de URL. Del lado de la integración: los plugins usan Bearer, no Basic. Y del lado del Plugin: IConfiguration no está en el contenedor de inyección, así que usás una factory; el DevHost no tiene mock de auth, necesita la connection string del Dashboard y probás con Bearer admin; y cuando generás una feature nueva, no se registra sola, la tenés que registrar a mano. Lo importante de este slide: esto es justo la red de seguridad. Estos son exactamente los errores que los advisors condicionales del harness atrapan antes de que lleguen a vos.

## [SLIDE 65 · #s-bz-circulo]

Y acá se cierra el círculo. Cerramos como abrimos. Todo lo que acabás de hacer a mano —escribir el componente, el endpoint, registrarlo, correr el dotnet test, mandar el curl con el Bearer— es exactamente el trabajo que el harness automatiza. En el día a día no lo tecleás. Tu próximo Form y tu próximo Plugin nacen de una historia, los implementa el harness con sus advisors y su Definition of Done, siguiendo la disciplina de SDD. Pensalo así: auth, transacciones, anti-SQLi, rate-limit, versionado, deploy, eso te come el sprint, y el framework ya lo escribió y lo probó, viene en la caja. Lo único que queda es tu lógica de negocio, y esa la produce el harness sobre una story ya afilada, revisada por advisors que conocen Bizuit. Plomería resuelta por lógica disciplinada por advisors que saben el stack, eso es producción en horas, no en semanas. No son cinco temas sueltos: es un solo flujo.


# PARTE 4 · CIERRE

## [SLIDE 66 · #cierre-tesis]

Volvamos a la pregunta del principio: ¿cómo construimos software en TYCON en 2026? La respuesta fue una sola idea, sostenida de punta a punta. Y no es un truco de prompting ni esperar una IA más lista. Es esto: la spec manda, el código la sirve, la verificación es mecánica. Eso es SDD, y es el fundamento de todo el viaje. Invierte quién tiene la verdad. Antes el código era el hecho y la spec una sugerencia que nadie releía. Ahora la spec es la fuente de verdad: es git para el porqué, versionás la decisión detrás del código. Y como una disciplina que depende de que alguien se acuerde de cumplirla no es disciplina sino buena voluntad, el harness no la inventa: la mueve afuera del modelo. Cuatro capas: SDD es el fundamento; el harness es el enforcement; BMAD es la herramienta que opera esa disciplina —si BMAD desaparece mañana, SDD sigue de pie—; y Bizuit es el producto real donde todo bajó a tierra. La IA propone; la spec manda y el harness hace que se cumpla.

## [SLIDE 67 · #cierre-viaje]

El viaje, en tres partes, para anclarlo. Tramo uno, los fundamentos de SDD: la spec manda. Aprendiste a pensar y escribir la spec antes que el código, como antídoto al vibe coding y al caso Replit, donde un agente borró la base entera. La curva de Boehm en números: un error sale un dólar en la spec, diez en el código, cien en producción. Una spec son cinco piezas, no un acceptance criteria suelto. Y la prueba que cierra el argumento: la planta de alimentos, tres días de trabajo, cero líneas de código, cincuenta y ocho bugs cazados en la spec. Tramo dos, el harness de TYCON: la disciplina vive afuera del modelo. El LLM olvida, es inconsistente, y declara listo sin probar. El harness mueve el determinismo afuera, sobre las siete primitivas de Claude Code, y encima TYCON arma la maquinaria: engram, el pipeline, veinticinco y pico de advisors, el loop de autocorrección. La clave: el sistema no confía en el modelo. Y tramo tres, Bizuit: el stack que acelera, donde el harness está más filoso porque los advisors condicionales ya conocen el framework.

## [SLIDE 68 · #cierre-defecto]

Y así se cumple la promesa. Cada defecto que hacía poco confiable a la IA sola tiene su antídoto, y todos los antídotos están fuera del modelo. ¿Olvida entre sesiones? Engram más las guías compartidas, que son un MCP y el CLAUDE.md. ¿Se saltea pasos, cherry-pickea? El pipeline más los hooks que verifican, un skill y un hook. ¿No audita su propio código? Más de veinticinco advisors con privilegio mínimo, subagentes. ¿Declara done sin probar? El gate de Definition of Done en runtime, con curl real y end-to-end, un subagente más un hook. Acordate del genio con amnesia con el que abrimos: ese era el problema. Esto es el antídoto. Y nada de esto es magia: es determinismo y memoria movidos afuera del LLM. El truco es repartir todo eso afuera del modelo, no esperar un modelo más listo. Pensalo como un auto: BMAD es el motor; el harness TYCON es el chasis, los frenos y el tablero; el pipeline es quien maneja.

## [SLIDE 69 · #cierre-dia1]

¿Y qué hacés vos, en concreto, el día uno? Tres cosas. Uno: instalás. Es un setup que se hace una vez por máquina —engram, los hooks, codegraph— y el hook de SessionStart te sincroniza las guías solo. Dos: trabajás normal. Con el agente escribís la historia y decís implementemos la story tal. El pipeline arranca, te pide aprobar el plan, audita, y para en los gates donde te necesita. Tres: confiás en la red. No te tenés que acordar de correr los advisors, ni de trackear las horas, ni de cerrar los work items. Los hooks se encargan. Vos revisás y aprobás. Eso es el harness TYCON: la disciplina movida afuera del modelo, hecha red. No espera una IA más confiable; la vuelve confiable desde afuera. Y la frase para llevarte, la que quiero que se vayan repitiendo: si no está en la spec, la IA lo inventa. Cada vez. Eso sí, un matiz para que no suene dogmático: esto no es para un hotfix de cinco líneas. La formalidad escala con el riesgo. Gracias.


# APÉNDICES — MATERIAL DE CONSULTA

## [SLIDE 70 · #apx-index]

*(Apéndices — material de respaldo. Se consultan a demanda o se saltean en vivo.)*

## [SLIDE 71 · #A1]

La matriz, a demanda. No la leo fila por fila. Una sola idea: la misma fase aparece tres veces, con tres responsables. SDD la exige, BMAD la ejecuta con un skill, el harness TYCON la blinda. La fila resaltada —la review adversarial— lo resume: SDD la exige dos veces, BMAD la ofrece como skill manual, el harness la vuelve automática con más de veinticinco subagentes. De exigida, a ofrecida, a puesta en código.

## [SLIDE 72 · #A2]

La escalera en detalle, por si alguien quiere el mapa completo. Dos bandas: una protege que construyas lo correcto —la define SDD, sobre los artefactos—; la otra protege que entregues bien —la agrega el harness, sobre el build y el runtime—. Y un candado que cruza las dos: el control del alcance firmado, que frena cualquier cambio que toque algo firmado por el cliente. La frase clave: SDD confía en que el operador respete los gates; el harness no confía, los hace cumplir.

## [SLIDE 73 · #A3]

La tabla de hooks. No la leo entera. Lo que quiero mostrar es que hay un reflejo automático en cada momento sensible: arrancás sesión y sincroniza reglas, te olvidás de trackear horas y lo detecta, vas a saltarte un paso y lo bloquea, hay colisión de archivos entre sesiones y avisa. Es el determinismo clavado fuera del modelo.

## [SLIDE 74 · #A4]

El catálogo completo de advisors. La idea es un ejército de becarios auditores que no pueden hacer daño: casi todos solo leen, no editan. Los nombres son crípticos; lo que importa es la pregunta que hace cada uno. Story, tests, convenciones, seguridad, infra condicional, y los gates. Cada hallazgo cita su regla con un identificador estable.

## [SLIDE 75 · #A5]

El pipeline paso a paso. Naranja te pregunto, verde es gate. El humano aprueba en dos puntos: el plan y el resultado. Todo lo del medio lo corre el harness. Y dos detalles: el pipeline decide qué advisors correr, y un hook registra las invocaciones reales —no confía en que el modelo diga que ya los corrió todos—. Esa regla nació de un caso real en que el modelo salteó algunos en silencio.

## [SLIDE 76 · #A6]

Genealogía, a demanda. No leo las fechas de corrido. El punto es uno: SDD no nació en 2025, hereda de TDD, BDD, contratos y OpenAPI —cada uno dejó una pieza concreta en la spec de hoy—; lo nuevo es el LLM como motor que la hizo viable a escala. Tres ejes ortogonales: las eras, los tres niveles según cuánto vive la spec, y las cinco capas según quién toca qué. BMAD es Nivel 2: spec anclada y viva.

## [SLIDE 77 · #A7]

El mapa de los artefactos de una spec, como respaldo. Cinco archivos, cada uno contesta una pregunta del agente. La tabla "Sin X, síntoma" muestra qué pasa cuando falta cada uno. Y debajo, la anatomía conceptual: requisitos, restricciones, arquitectura, criterios y glosario. El remate: el criterio de aceptación responde una pregunta; la spec responde todas. Si no está, la IA inventa. Cada vez.