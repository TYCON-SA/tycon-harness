# El arnés en un minuto

[English](one-minute.md) · Castellano

**Qué es.** Un ciclo de desarrollo para tu agente de código (Claude Code, Codex o Cursor). El agente escribe rápido; el arnés
hace que lo haga con método: cada cambio queda escrito antes, se prueba y lo revisan otros agentes. Y hay controles que
frenan, no sólo avisan.

**El primer día, en tres pasos:**

1. **Instalá**, en la terminal: `npx @tyconsa/harness@latest`. Te muestra qué cambia y pregunta una vez. Hace falta
   Node 22 o posterior y tu agente ya instalado (en Windows, PowerShell 7 y Git para Windows).
2. **Abrí tu agente en la carpeta de tu repo y pedí** «creá una historia para …» con lo que quieras hacer. La arma
   contestando tres preguntas en llano (qué tiene que hacer, cómo se ve que anda y qué no tiene que tocar), te la
   muestra y la escribe con tu «sí».
3. **Decí «implementemos la story» y elegí el modo de trabajo** en el cuadro. El modo dice qué pasos lleva: con
   «Funcionalidad nueva», todos (el plan, las pruebas, el código, los revisores y la prueba en vivo). Al final te
   deja el mensaje del commit. Si el cuadro no sale, los modos no están prendidos ahí y van todos los pasos.

**Lo que nunca hace sin vos:** nunca commitea ni sube cambios sin tu permiso, y nunca elige el modo por vos. El plan de
algo delicado lo aprobás siempre vos; el de rutina, quien diga el modo, o siempre una persona si tu
organización lo pide.

**Las palabras del arnés:**

| Palabra | Qué es |
|---|---|
| **historia** | tu pedido escrito, con sus criterios y sus pruebas; el agente la sigue |
| **revisor** | un agente que revisa el cambio antes del commit (seguridad, convenciones, cobertura) |
| **freno** | un control que frena un comando y dice por qué y cómo seguir |
| **ejecución** | una pasada del recorrido de una historia, de la validación al commit |
| **pedido de cambio** | el pull request: la propuesta de un cambio a la rama principal, que alguien aprueba antes de que entre |
| **modo de trabajo** | qué pasos lleva un cambio; lo elegís vos: Funcionalidad nueva, Mejora, Cambio chico o Urgencia (los dos últimos no necesitan historia) |

Si algo no anda: `/tycon-harness` en Claude Code dice qué falta, sin tocar nada; desde cualquier terminal,
`node ~/.claude/tycon-harness/scripts/setup/harness.js doctor` hace lo mismo.

**¿Varias sesiones a la vez?** Es optativo: en la sesión que va a ordenar a las demás escribí «Esta sesión es la
coordinadora». Desde ahí le hablás a una sola pestaña, y lo que las otras necesitan de vos te llega ahí. En modo
normal, el permiso que pide una sesión de fondo te llega como cuadro, con el pedido entero: lo aprobás con un click o
decís que no. En modo automático casi no se pide permiso, y lo que igual se pide queda en la ventana de esa sesión,
con aviso a la coordinadora. Sin permisos, no se pide nada. Con una o dos sesiones no hace falta. Cómo funciona:
[Trabajar con una coordinadora](../guides/working-with-a-coordinator.md). Todo lo demás está en la
[portada](../README.es.md).
