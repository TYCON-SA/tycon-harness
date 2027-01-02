/*
 * page.js — el código de la página de la oficina. Lo cargan igual la oficina local y la pestaña «Oficinas» del sitio;
 * el HTML (page.html) no trae código, y la fuente la dice su atributo `data-source`.
 *
 * La librería 3D se pide recién al armar una sala: si no carga, las tarjetas y la tabla siguen andando.
 */
// la fuente la dice la página: `local`, `site` o `demo`. Sin ninguna, la foto fija, que lleva sus datos adentro
const RAIZ=document.documentElement,SOURCE=RAIZ.dataset.source||null,CON_OFICINAS=SOURCE==="site"||SOURCE==="demo";
let DATA=(()=>{const b=document.getElementById("officeData");return b?JSON.parse(b.textContent):{}})();
// con el proceso local, las fotos llegan por el WebSocket; la página nunca le manda nada
const LIVE=SOURCE==="local"?{token:RAIZ.dataset.token}:null;
const el=(t,c,txt)=>{const e=document.createElement(t);if(c)e.className=c;if(txt!=null)e.textContent=txt;return e};
// idioma: desde
// El idioma de la página: en el sitio, el de quien mira (el `lang` que puso el sitio); en la oficina local y en la foto
// fija, el del navegador. Los textos fijos de la página salen en ese idioma: se traducen al aparecer, por su texto entero
// (EN) o por una frase con datos (PATRONES_EN). Lo que arma la foto (estados, notas, temas) llega como vino.
const LANG=CON_OFICINAS?(RAIZ.lang==="en"?"en":"es"):(/^en\b/i.test((navigator&&navigator.language)||"")?"en":"es");
const EN={
  // el tablero del equipo en Oficinas (historia 8.342)
  "El tablero del equipo":"The team board","Nada por ahora en el tablero.":"Nothing on the board for now.","el sitio no tiene tablero":"the site has no board","el sitio no pudo leer el tablero":"the site could not read the board",
  "el sitio perdió el tablero: se recupera con `board.js migrate-to-site --from-copy`":"the site lost the board: recover it with `board.js migrate-to-site --from-copy`",
  "Oficina del arnés":"Harness office","Abrir el sitio":"Open the site","Oficinas":"Offices",
  "Una oficina por máquina: cada persona es una sesión de agente; abajo, cada sesión con el avance de su trabajo. Tocá una oficina para agrandarla y, adentro, una persona para ver qué hace.":"One office per machine: each person is an agent session; below, each session with the progress of its work. Tap an office to enlarge it and, inside, a person to see what they are doing.",
  "← Volver a todas":"← Back to all","Te toca a vos":"Your turn","Etiquetas":"Labels","Siempre":"Always","Al pasar el mouse":"On mouse over",
  "Arrastrá para girar · ⌘ o Ctrl más rueda, o pellizco, para acercar · tocá a alguien o el panel de la pared para ver el detalle":"Drag to turn · ⌘ or Ctrl plus wheel, or pinch, to zoom · tap someone or the wall panel to see the detail",
  "Las sesiones":"The sessions",
  "Lo que te necesita":"What needs you",
  "con pipeline":"with a pipeline",
  "sin pipeline":"without a pipeline",
  "firmas del pipeline (plan, hallazgos o pull request)":"pipeline signatures (plan, findings or pull request)",
  "otras firmas y permisos":"other signatures and permissions",
  "ejecuciones del pipeline":"pipeline runs",
  "pedidos sin pipeline":"pull requests without a pipeline",
  "Sin pipeline":"No pipeline",
  "En curso, sin ejecución del pipeline":"In progress, without a pipeline run",
  "Fuera del recorrido":"Outside the route",
  "trabajo":"work item",
  "trabajos":"work items",
  "Cómo cierra con el kanban":"How it adds up with the kanban",
  "Ningún trabajo en curso sin pipeline ahora.":"No work in progress without a pipeline now.",
  "El recorrido de una historia con ejecución del pipeline, de punta a punta. Cada caja dice cuántas historias están en ese paso ahora; «Sin pipeline», el trabajo en curso sin ejecución (el modo ágil o una fila del tablero). Tocá una caja para ver cuáles son.":"The route of a story with a pipeline run, end to end. Each box says how many stories are at that step now; «No pipeline», the work in progress without a run (agile mode or a board row). Tap a box to see which ones.",
  "Acá cuentan sólo las tres firmas del pipeline: el plan, los hallazgos y el pull request. La columna «Tu firma» del kanban suma también las demás firmas y permisos.":"Only the three pipeline signatures count here: the plan, the findings and the pull request. The kanban «Your signature» column also adds the other signatures and permissions.",
  "Son las historias que el kanban pliega en «Sin sesión», con su propio número: la cuenta de esa columna no las suma.":"These are the stories the kanban folds into «No session», with their own number: that column count does not add them.",
  "Las mismas tarjetas que el kanban tiene en «En curso» sin una ejecución del pipeline.":"The same cards the kanban has in «In progress» without a pipeline run.",
  "Las firmas y los cuadros se contestan donde dice cada uno. Desde acá sólo se contesta una espera en texto, y nada de lo que escribas acá firma, aprueba ni contesta un cuadro.":"Signatures and dialogs are answered where each one says. From here you can only answer a text wait, and nothing you write here signs, approves or answers a dialog.",
  "«Prometido» es la hora que dio la ejecución al arrancar; «Termina» es la de ahora, que se recalcula al entrar a cada paso y queda fija hasta el próximo. La diferencia sale en rojo si va más de 15 minutos tarde y en verde si va más de 15 minutos antes.":"«Promised» is the time the run gave when it started; «Ends» is the current one, recalculated when each step starts and fixed until the next. The difference shows in red if it is more than 15 minutes late and in green if it is more than 15 minutes early.",
  "Flujo":"Flow","Por empezar":"To start","Validar":"Validate","Planear":"Plan","Programar":"Build","Revisar":"Review",
  "Nada espera tu firma":"Nothing waits for your signature","Sin firmas en este paso":"No signatures in this step","Ninguna historia espera tu firma":"No story waits for your signature",
  "1 historia espera tu firma":"1 story waits for your signature","1 historia":"1 story","historia":"story","historias":"stories",
  "Ninguna historia en este paso ahora.":"No story in this step now.","Se ve en la oficina local":"Shown in the local office","Historias listas sin ninguna sesión":"Ready stories without any session",
  "Sólo para leer: las firmas se dan en la sesión, como siempre.":"Read only: signatures are given in the session, as always.","Dónde está cada historia":"Where each story is",
  "El recorrido de una historia, de punta a punta. Cada caja dice cuántas historias están en ese paso ahora. Tocá una caja para ver cuáles son.":"The path of a story, end to end. Each box says how many stories are in that step now. Tap a box to see which ones.",
  "Cuentan las historias de las sesiones de la máquina de esta oficina. Cada una está en la caja del paso en que va su ejecución; cuando avanza, cambia de caja con la foto siguiente.":"They count the stories of the sessions of this office's machine. Each one is in the box of the step its run is on; when it moves on, it changes box with the next photo.",
  "El trabajo":"The work","Tablas":"Tables","Kanban":"Kanban","Buscar":"Search","Ir":"Go","Ver como tabla":"See as a table","Trabajo":"Work","Estado":"State",
  "Fin estimado":"Estimated end","Sesión":"Session","Carpeta":"Folder","Las sesiones trabajando en la oficina":"The sessions working in the office","Acercar":"Zoom in","Alejar":"Zoom out","Conversación":"Conversation",
  "Trabajando":"Working","Corriendo pruebas":"Running tests","Parada":"Stopped","Esperando entrar":"Waiting to merge","Esperando":"Waiting","Tu firma":"Your signature","Te pregunta":"Asks you",
  // los pasos de una ejecución, como los nombra el pipeline (la misma traducción que `paso.<id>` del sitio), y la etiqueta
  // del resumen de cada oficina
  "Arranque":"Start","Validar la historia":"Validate the story","Armar el plan":"Draft the plan",
  "Implementar":"Implement","Correr las pruebas":"Run the tests","Revisores":"Reviewers",
  "Hallazgos":"Findings","Probar en vivo":"Try it live","Preparar el pull request":"Prepare the pull request","Cerrar la historia":"Close the story",
  "coordina":"coordinates",
  // lo que espera una sesión, como lo dicen las ejecuciones
  "el plan espera tu firma":"the plan waits for your signature","Espera su turno para entrar":"Waits for its turn to merge",
  "Libre":"Free","Coordinando":"Coordinating","Inactiva":"Inactive","Terminado, falta cerrar":"Done, still to close","Pasada de la hora":"Past its time","Atrasada":"Behind","En hora":"On time",
  "Agentes de IA":"AI agents","Pendientes":"Pending","Cómo viene":"How it is going","Pendientes por día":"Pending per day","tocá para ver el detalle":"tap to see the detail","TU FIRMA":"SIGN","PARADA":"STOPPED",
  "A medio camino":"Halfway","Camino corto":"Short path","Cargando las oficinas…":"Loading the offices…","Con la coordinadora":"With the coordinator","Con las sesiones":"With the sessions",
  "Con quién":"With whom","Con qué sesión":"With which session","Con vos":"With you","De la historia":"From the story","Detalle de la sesión":"Session detail","Detalle de la tarjeta":"Card detail",
  "El mensaje está vacío.":"The message is empty.","En pausa":"Paused","Espera a la Coordinadora":"Waits for the coordinator","Espera tu firma":"Waits for your signature","Esperan a main":"Waiting for main",
  "Esperan a otra sesión":"Waiting for another session","Esperan al dueño":"Waiting for the owner","Esta sesión está cerrada: no recibe mensajes.":"This session is closed: it does not receive messages.",
  "Esta sesión no puede recibir mensajes de la oficina.":"This session cannot receive messages from the office.","Esta sesión ya no está en la oficina.":"This session is no longer in the office.",
  "Esto le llega como un mensaje tuyo. No firma ni aprueba nada.":"It reaches the session as a message from you. It does not sign or approve anything.",
  "Está esperando que contestes su cuadro: lo va a leer cuando lo hagas.":"It is waiting for you to answer its question box: it will read this when you do.",
  "Hace más de un minuto que no llega nada del sitio: lo que ves puede estar atrasado. Vuelvo a conectar.":"Nothing has arrived from the site for over a minute: what you see may be behind. Reconnecting.",
  "Haciendo ahora":"Doing now","Incluye su agente":"Includes its agent","La conversación de esta sesión no se lee desde la oficina.":"This session's conversation is not read from the office.",
  "La conversación de esta sesión todavía no llegó al sitio.":"This session's conversation has not reached the site yet.","La oficina se cerró. Corré /office otra vez para verla al día.":"The office closed. Run /office again to see it up to date.",
  "Llegan de la máquina al sitio, que los guarda sólo en su memoria.":"They go from the machine to the site, which keeps them only in memory.","Lo recibió.":"It received it.",
  "Lo va a recibir cuando termine lo que está haciendo.":"It will receive it when it finishes what it is doing.","Mandar igual":"Send anyway","Mano levantada":"Hand raised","Memoria: no medida":"Memory: not measured",
  "Mensaje de arranque":"Starting message","Mientras tanto":"Meanwhile","Nada por ahora":"Nothing for now","Nada por ahora: no hay firmas pendientes ni pedidos en el tablero.":"Nothing for now: no pending signatures or requests on the board.",
  "Nadie trabaja en esta máquina.":"Nobody is working on this machine.","No hay mensajes con la coordinadora en lo último de su conversación.":"No messages with the coordinator in the latest part of its conversation.",
  "No hay mensajes con las sesiones en lo último de su conversación.":"No messages with the sessions in the latest part of its conversation.","No hay mensajes con vos en lo último de su conversación.":"No messages with you in the latest part of its conversation.",
  "No hay nada pendiente en esta máquina.":"Nothing is pending on this machine.","No hay sesiones abiertas en esta máquina.":"There are no open sessions on this machine.","No le llegó.":"It did not get it.",
  "No pude traer las oficinas de ejemplo.":"I could not bring the sample offices.","No se guardan en el disco. Si esta máquina está aprobada en el sitio de la organización, se ven también ahí.":"They are not saved to disk. If this machine is approved on the organization's site, they show there too.",
  "No se pudo leer la conversación de esta sesión.":"This session's conversation could not be read.","No se pudo mandar.":"It could not be sent.","Oficinas del equipo":"Team offices","Sitio de la organización":"Organization site","Otros proyectos":"Other projects",
  "Pasos de la ejecución":"Steps of the run","Modo":"Mode","salteado por el modo":"skipped by the mode","Funcionalidad nueva":"New feature","Mejora":"Improvement","Cambio chico":"Small change","Urgencia":"Urgent","Por qué":"Why","Procesador: no medido":"Processor: not measured","Sin título":"Untitled","Te toca":"Your turn","Tocala para ver su sala.":"Tap it to see its room.",
  "Tenés demasiadas ventanas abiertas en las oficinas: cerrá otra pestaña y recargá esta.":"You have too many office windows open: close another tab and reload this one.",
  "Todavía no contestó: mirá su conversación más tarde.":"No answer yet: check its conversation later.","Todavía no hay oficinas para mostrarte: aparecen cuando una máquina confirmada a tu nombre se conecta.":"There are no offices to show you yet: they appear when a machine confirmed in your name connects.",
  "Tokens consumidos":"Tokens used","Tu sesión venció o tu cuenta ya no está en la lista: volvé a entrar al sitio.":"Your session expired or your account is no longer on the list: sign in to the site again.",
  "Ver conversación":"See conversation","Vos · desde la oficina":"You · from the office","Vos":"You","cerrada, sin hora":"closed, no time","esperan o libres":"waiting or free","espera o está libre":"waiting or free","espera tu firma":"waiting for your signature","esperan tu firma":"waiting for your signature",
  "la oficina no contestó":"the office did not answer","más nueva que el sitio":"newer than the site","no medido":"not measured","posible clave copiada":"possible copied key","reconectando: el sitio se reinició":"reconnecting: the site restarted",
  "sin dato":"no data","sin hora":"no time","una conversación sin su forma":"a conversation without its shape","Última acción":"Last action","Escribí un número, como T-41 o 41.":"Type a number, such as T-41 or 41.",
  "Esta máquina no tiene coordinadora designada: no hay con quién cruzar los mensajes.":"This machine has no designated coordinator: there is no one to cross the messages with.",
  "No pude dibujar la última novedad; muestro la anterior.":"I could not draw the latest update; showing the previous one.",
  "Firma":"Signature","Cuadro":"Question box","Del tablero":"From the board","Pendiente":"Pending",
  "Sin una opción recomendada anotada.":"No recommended option noted.",
  "Para contestarla desde acá, abrí la oficina viva con /office.":"To answer it from here, open the live office with /office.",
  "Avance":"Progress","Cerradas":"Closed","Cerrar":"Close","Contexto":"Context","Cuándo":"When","Encargo":"Assignment","Espera":"Waits","Grupo":"Group","Haciendo":"Doing","Historia":"Story","Mandar":"Send",
  "Marca":"Mark","Modelo":"Model","Motivo":"Reason","Nada":"Nothing","Nota":"Note","Novedades":"News","Pedido":"Request","Prometido":"Promised","Propuesta":"Proposal","Quitada":"Removed","Quitar":"Remove",
  "Quién":"Who","Riesgo":"Risk","Termina":"Ends","Trabado":"Stuck"
  ,"Espera main.":"Waits for main.","Leyendo…":"Reading…","Mandado.":"Sent.","No se guardan en el disco.":"They are not saved to disk.","Si esta máquina está aprobada en el sitio de la organización, se ven también ahí.":"If this machine is approved on the organization's site, they show there too.","sesión":"session","sesiones":"sessions","trabajando":"working","y algo más":"and something else",
  "Las contraseñas y las claves se tapan.":"Passwords and keys are hidden.","No pude dibujar la última novedad; la oficina muestra la anterior.":"I could not draw the latest update; the office shows the previous one.",
  "Corré /office otra vez si sigue así.":"Run /office again if it keeps happening.","Lo que ves es lo último que llegó; vuelvo a intentar en":"What you see is the last that arrived; trying again in",
  "Se cortó la conexión con el sitio.":"The connection with the site was cut.",
  "Este navegador no pudo cargar la oficina en 3D; las tarjetas y la tabla tienen lo mismo.":"This browser could not load the office in 3D; the cards and the table have the same.",
  "Este navegador no puede mostrar la oficina en 3D; las tarjetas y la tabla tienen lo mismo.":"This browser cannot show the office in 3D; the cards and the table have the same.",
  "Tus últimos 20 mensajes con sus respuestas, y los últimos 10 con la coordinadora.":"Your last 20 messages with their answers, and the last 10 with the coordinator.",
  "Tus últimos 20 mensajes con sus respuestas, y los últimos 10 con cada sesión, en orden; primero la que habló último.":"Your last 20 messages with their answers, and the last 10 with each session, in order; the one that spoke last first.",
  // lo que arma la foto (office.js y sus piezas): columnas, tablas, grupos, horas y lo que hace cada sesión
  "Hoy":"Today","Sin tema":"No topic","Esta semana":"This week","La semana que viene":"Next week","Más adelante":"Later","Tema":"Topic","Qué tendremos":"What we will have","Cómo va":"How it goes","Qué queda":"What is left",
  "En curso":"In progress","Esperan entrar":"Waiting to merge","Terminado":"Done","Terminados hoy":"Done today","Sin sesión":"No session","Lo terminado antes de hoy":"Done before today","No hay pendientes":"Nothing pending","Ninguno en esta oficina: los del equipo están en «El tablero del equipo», arriba.":"None in this office: the team's are in «The team board», above.",
  "Otra cosa":"Something else","Otro proyecto":"Other project","Qué":"What","Sesión de prueba":"Test session","Revisión a fondo":"Adversarial pass","Pase adversarial":"Adversarial pass",
  "se pasó de la hora":"past its time","en hora":"on time","sin hora estimada":"no estimated time","sin número":"no number","sin respuesta":"no answer","se cerró sin entrar":"closed without merging",
  "parada, no anotó qué espera":"stopped, did not note what it waits for","espera a su persona":"waits for its person","espera una tarea de fondo":"waits for a background task","esperando entrar":"waiting to merge",
  "que apruebes el plan":"for you to approve the plan","la firma la coordinadora":"the coordinator signs it","el dueño":"the owner","no se ve qué hace":"what it does is not visible",
  "en la cola":"in the queue","fuera de la cola":"out of the queue","con auto-completar":"with auto-complete","choca con main":"conflicts with main","en borrador":"draft","en revisión":"in review","en curso":"in progress","lista":"ready",
  "Coordina las sesiones de esta máquina":"Coordinates the sessions of this machine","Coordina las sesiones de esta máquina.":"Coordinates the sessions of this machine.","Sin trabajo":"No work",
  "Una prueba: su cuadro es parte de la prueba.":"A test: its question box is part of the test.","Implementa su historia.":"Implements its story.","Trabaja sin pipeline.":"Works without the pipeline.",
  "Hace un trabajo suelto, sin pasos fijos.":"Does a loose job, without fixed steps.","Trabaja en algo de fondo.":"Works on something in the background.","Espera tu respuesta o un permiso.":"Waits for your answer or a permission.",
  "Te hizo una pregunta en su pantalla.":"Asked you a question on its screen.","Sigue con algo: tocó archivos hace poco.":"Still on something: it touched files recently.","Sin novedades.":"No news.",
  "Terminó: sus cambios están entrando a los repos.":"Done: its changes are merging into the repos.","Terminó, pero sus pedidos no están en la cola.":"Done, but its requests are not in the queue.",
  "Terminó, pero sus pedidos no están en la cola y su pedido choca con main.":"Done, but its requests are not in the queue and its request conflicts with main.",
  "Ahora no hay pruebas corriendo.":"No tests are running now.","No se sabe si hay pruebas corriendo.":"It is not known whether tests are running.","Abrir el pull request":"Open the pull request","Aprobar el plan":"Approve the plan",
  "Un pedido sin título":"An untitled request","Un trabajo sin nombre":"An unnamed job","Abiertas: sin dato":"Open: no data","No pude leer los pendientes de tus proyectos":"I could not read the pending work of your projects",
  "Los pedidos no se midieron: no hay una lectura de los últimos 15 minutos.":"The requests were not measured: there is no reading from the last 15 minutes.",
  "De un trabajo de una sesión cerrada no se pudo saber si dejó algo sin terminar.":"For one job of a closed session it could not be known whether it left something unfinished.",
  "No pude leer la lista de sesiones de Codex: alguna de estas personas puede ser un agente.":"I could not read the list of Codex sessions: some of these people may be an agent.",
  "Esto no aprueba nada: para aprobar, contestá el cuadro.":"This approves nothing: to approve, answer the question box.","Esa sesión no está en la oficina.":"That session is not in the office.",
  "El mensaje es demasiado largo.":"The message is too long.","Se le entregó y no aparece en su conversación.":"It was delivered and does not appear in its conversation.","No se pudo seguir el mensaje.":"The message could not be followed.",
  "Esta sesión es de Codex: desde acá no se le puede escribir.":"This session is a Codex one: it cannot be written to from here.",
  "Esta sesión no puede recibir mensajes de la oficina. Escribile una vez en su pestaña y vuelve a poder.":"This session cannot receive messages from the office. Write to it once in its tab and it can again.",
  "1 espera entrar":"1 waiting to merge","1 espera tu firma":"1 waiting for your signature","1 pasó su hora":"1 past its time","1 terminado hoy":"1 done today","1 no se pudo leer":"1 could not be read","revisando":"reviewing"
};
// lo que se le sumó a una ejecución: las reglas de fábrica (work-rules.js) y los motivos sin regla. Van aparte de EN: el
// nombre suelto de una regla puede ser un tema del tablero, que queda como lo escribieron
const SUMADO_EN={"Base de datos":"Database","Pagos":"Payments","Permisos":"Permissions","Secretos y cifrado":"Secrets and encryption","Producción":"Production","Controles del arnés":"Harness controls","Dependencias":"Dependencies","Concurrencia":"Concurrency","Declarada por la historia":"Declared by the story",
  "Revisar el plan":"Review the plan","control fijo del arnés":"fixed harness control","no se pudo medir el cambio":"the change could not be measured","no se sabe qué lo pidió":"unknown what asked for it",
  "en la nube la suma la organización, y el modo no la trae":"in the cloud the organization adds it, and the mode does not include it"};
const sumadoEn=x=>Object.prototype.hasOwnProperty.call(SUMADO_EN,x)?SUMADO_EN[x]:x.replace(/^Superficie compartida de /,"Shared surface of ").replace(/^Concurrencia de /,"Concurrency of ");
// las frases con un dato adentro: el texto entero, con el dato en su lugar. Una función recibe lo encontrado y traduce lo
// que hace falta de adentro
const PATRONES_EN=[
  [/^sumado: (.+)$/,(m,x)=>"added: "+sumadoEn(x)],[/^sumado (Revisar el plan): (.+)$/,(m,p,x)=>"added "+sumadoEn(p)+": "+sumadoEn(x)],
  // sólo los pasos que se pueden sumar: un título que empieza con «+» queda como lo escribieron
  [/^\+ ((?:(?:, )?(?:Revisar el plan|Revisores|Revisión a fondo|Hallazgos|Probar en vivo))+): (.+)$/,(m,p,x)=>"+ "+p.split(", ").map(n=>traducirTexto(sumadoEn(n))).join(", ")+": "+sumadoEn(x)],
  [/^Dónde se contesta: (.+)$/,"Where to answer it: $1"],[/^Por qué sólo vos: (.+)$/,"Why only you: $1"],[/^Recomendada: (.+)$/,"Recommended: $1"],
  [/^(Firma|Cuadro|Espera|Del tablero|Pendiente): (.+)$/,(m,etiqueta,dato)=>`${traducirTexto(etiqueta)}: ${dato}`],
  [/^Agrandar la oficina de (.+)$/,"Enlarge the office of $1"],[/^sin novedades desde las (.+)$/,"no news since $1"],[/^sin conexión desde (.+)$/,"no connection since $1"],
  [/^Te toca: (.+)$/,"Your turn: $1"],[/^Trabado: (.+)$/,"Stuck: $1"],[/^Conversación de (.+)$/,"Conversation with $1"],[/^Escribirle a (.+)$/,"Write to $1"],[/^Mensaje para (.+)$/,"Message for $1"],
  [/^La oficina de (.+)$/,"The office of $1"],[/^Las sesiones de (.+), como estaban a las (.+) \(después, sin conexión\)$/,"The sessions of $1, as they were at $2 (no connection since then)"],[/^Las sesiones de (.+)$/,"The sessions of $1"],[/^Al día a las (.+)$/,"Up to date at $1"],[/^pedidos leídos a las (.+)$/,"requests read at $1"],
  [/^(.+): no llegan fotos nuevas$/,(m,x)=>traducir(x)+": no new photos arrive"],[/^foto de las (.+)$/,"photo at $1"],
  [/^Libres: (.+)$/,"Free: $1"],[/^Inactiva: (.+)$/,"Inactive: $1"],[/^Memoria en uso: (.+)$/,"Memory in use: $1"],[/^Procesador: (.+)$/,"Processor: $1"],[/^No se pudo leer: (.+)$/,"Could not read: $1"],
  [/^No se pudo quitar: (.+)$/,"Could not remove: $1"],[/^última actividad (.+)$/,"last activity $1"],[/^última novedad (.+)$/,"last news $1"],
  [/^(\d+) trabajos?$/,(m,n)=>n==="1"?"1 work item":n+" work items"],[/^Te necesita: (.+)$/,"Needs you: $1"],[/^de esas, 1 es firma$/,"of those, 1 is a signature"],[/^de esas, (\d+) son firmas$/,"of those, $1 are signatures"],[/^(.+) en el kanban: (\d+) = (\d+) (.+) \+ (\d+) (.+)$/,(m,col,t,a,pa,b,pb)=>`${traducir(col)} in the kanban: ${t} = ${a} ${traducir(pa)} + ${b} ${traducir(pb)}`],
  [/^(\d+) historias esperan tu firma$/,"$1 stories wait for your signature"],[/^(\d+) historias$/,"$1 stories"],[/^ahora: (.+)$/,(m,x)=>"now: "+traducir(x)],[/^Espera tu firma: (.+)$/,"Waits for your signature: $1"],
  [/^Vos → (.+)$/,"You → $1"],[/^respondió (.+)$/,"answered $1"],[/^Ver los (\d+)$/,"See all $1"],[/^Las otras (\d+)$/,"The other $1"],[/^Incluye sus (\d+) agentes$/,"Includes its $1 agents"],
  [/^El mensaje pasa de (\d+) caracteres\.$/,"The message is over $1 characters."],[/^y (\d+) mensajes? más$/,"and $1 more message(s)"],[/^Historias de tus proyectos$/,"Stories of your projects"],
  [/^La (T-\d+|\d+) no está en el tablero\.$/,"$1 is not on the board."],[/^(⌘|Ctrl) \+ rueda para acercar$/,"$1 + wheel to zoom"],
  [/^Y (\d+) sesión\(es\) más: están en las tarjetas de abajo\.$/,"And $1 more session(s): they are in the cards below."],[/^(\d+) s\.$/,"$1 s."],
  // las de la foto
  [/^\+(.+) tarde$/,"+$1 late"],[/^(\d.*) antes$/,"$1 early"],[/^estaba para (.+)$/,"was due $1"],[/^desde las (.+)$/,"since $1"],[/^venció la espera «(.+)» \(anotada el (.+)\)$/,"its wait for «$1» expired (noted on $2)"],[/^parada desde las (.+)$/,"stopped since $1"],
  [/^Sin novedades desde las (.+)$/,"No news since $1"],[/^la anotó a las (.+)$/,"noted at $1"],[/^recalculada al pasar a (.+)$/,"recalculated on moving to $1"],[/^Va por el paso «(.+)»\.$/,"On the step «$1»."],
  [/^El tablero del equipo · Te toca: (\d+) · Hoy: (\d+) · Pendientes: (\d+)$/,"The team board · Your turn: $1 · Today: $2 · Pending: $3"],[/^El tablero del equipo: (.+)$/,(m,x)=>"The team board: "+traducir(x)],[/^Hechos · (\d+)$/,"Done · $1"],[/^espera (\d+) tareas de fondo$/,"waits for $1 background tasks"],[/^(\d+) esperan entrar$/,"$1 waiting to merge"],[/^(\d+) esperan tu firma$/,"$1 waiting for your signature"],[/^(\d+) pasaron su hora$/,"$1 past their time"],
  [/^(\d+) terminados hoy$/,"$1 done today"],[/^(\d+) a medio camino$/,"$1 halfway"],[/^(\d+) sin hora$/,"$1 without a time"],[/^(\d+) con hora$/,"$1 with a time"],[/^(\d+) no se pudieron leer$/,"$1 could not be read"],
  [/^(\d+) en curso$/,"$1 in progress"],[/^(\d+) en espera$/,"$1 waiting"],[/^(\d+) sin comenzar$/,"$1 not started"],[/^(\d+) abiertas$/,"$1 open"],[/^(.+): (\d+) abiertas$/,"$1: $2 open"],
  [/^Historia (\d[\w.-]*)$/,"Story $1"],[/^Armada a las (.+)$/,"Built at $1"],[/^Leído a las (.+)$/,"Read at $1"],[/^Tablero escrito a las (\S+)( \(vieja\))?( \(hora UTC\))?$/,(m,h,v,u)=>"Board written at "+h+(v?" (old)":"")+(u?" (UTC time)":"")],[/^copia del sitio de (\S+)$/,"site copy from $1"],
  [/^Terminó la story (.+): falta cerrarla\.$/,"Finished story $1: it still has to be closed."],[/^Aprobar el plan: (.+)$/,(m,...g)=>"Approve the plan: $1".replace(/\$(\d)/g,(x,k)=>g[k-1])],[/^Abrir el pull request: (.+)$/,(m,...g)=>"Open the pull request: $1".replace(/\$(\d)/g,(x,k)=>g[k-1])],
  [/^Contestar: (.+)$/,(m,...g)=>"Answer: $1".replace(/\$(\d)/g,(x,k)=>g[k-1])],[/^Firma: (.+)$/,(m,...g)=>"Signature: $1".replace(/\$(\d)/g,(x,k)=>g[k-1])],[/^Firmar: (.+)$/,(m,...g)=>"Sign: $1".replace(/\$(\d)/g,(x,k)=>g[k-1])],[/^Firmas \((\d+)\): (.+)$/,"Signatures ($1): $2"],[/^(.+) · Otro proyecto$/,"$1 · Other project"],
  [/^El dueño está ausente desde las (\S+) \(la puso (.+)\)$/,"The owner is away since $1 (set by $2)"],[/^vale hasta las (.+)$/,"valid until $1"],[/^y (\d+) más$/,"and $1 more"],[/^(\d+) agentes (.+)$/,"$1 agents $2"],[/^1 agente (.+)$/,"1 agent $1"],[/^Unos (\d+) agentes (.+)$/,"About $1 agents $2"],
  [/^(dom|lun|mar|mié|jue|vie|sáb)( \d\d:\d\d)$/,(m,d,h)=>({dom:"Sun",lun:"Mon",mar:"Tue","mié":"Wed",jue:"Thu",vie:"Fri","sáb":"Sat"})[d]+h]
];
// Un texto entero; si no, una frase con datos; si no, por partes: sin el símbolo de adelante, cada parte entre « · », y
// cada oración. Una parte que no se conoce queda como vino.
function traducir(s){
  if(LANG!=="en"||typeof s!=="string")return s;
  const m=/^(\s*)([\s\S]*?)(\s*)$/.exec(s),t=m[2];
  if(!t)return s;
  return m[1]+traducirTexto(t)+m[3];
}
function traducirTexto(t){
  if(Object.prototype.hasOwnProperty.call(EN,t))return EN[t];
  const partes=t.split(" · ");
  if(partes.length>1)return partes.map(traducirTexto).join(" · ");
  // lo capturado también se traduce, si es un texto que la página conoce
  for(const [re,en] of PATRONES_EN)if(re.test(t))return t.replace(re,typeof en==="function"?en:(...g)=>en.replace(/\$(\d)/g,(x,k)=>traducirTexto(g[+k])));
  const sim=/^([^\p{L}\p{N}«/]+)(\p{L}[\s\S]*)$/u.exec(t);
  if(sim)return sim[1]+traducirTexto(sim[2]);
  const oraciones=t.split(/(?<=[.;?!])\s+(?=[\p{Lu}¿«])/u);
  if(oraciones.length>1)return oraciones.map(traducirTexto).join(" ");
  const fin=/^(.*\S) (\d+ s\.)$/.exec(t);
  if(fin&&Object.prototype.hasOwnProperty.call(EN,fin[1]))return EN[fin[1]]+" "+fin[2];
  return t;
}
// idioma: hasta
// En inglés, cada texto de la oficina se traduce al aparecer: los nodos de texto, las etiquetas que se leen y lo que se
// dibuja en las paredes de la sala. La lógica de la página no cambia: los textos siguen siendo los mismos adentro.
// Lo que escribieron las personas y las sesiones (conversaciones, títulos) va marcado translate="no" y queda como vino.
const sinTraducir=n=>{const e=n.nodeType===1?n:n.parentElement;return !!(e&&e.closest&&e.closest('[translate="no"]'))};
function traducirNodo(n){
  if(sinTraducir(n))return;
  if(n.nodeType===3){const t=traducir(n.data);if(t!==n.data)n.data=t;return}
  if(n.nodeType!==1)return;
  for(const a of ["aria-label","placeholder","title"])if(n.hasAttribute(a)){const v=n.getAttribute(a),t=traducir(v);if(t!==v)n.setAttribute(a,t)}
  for(const c of n.childNodes)traducirNodo(c);
}
if(LANG==="en"){
  const raiz=document.querySelector(".contenido-oficina")||document.body;
  if(!CON_OFICINAS){RAIZ.lang="en";document.title=traducir(document.title);}
  traducirNodo(raiz);
  new MutationObserver(cambios=>{for(const c of cambios){if(c.type==="characterData"||c.type==="attributes")traducirNodo(c.target);else c.addedNodes.forEach(traducirNodo);}})
    .observe(raiz,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:["aria-label","placeholder","title"]});
  const pintar=CanvasRenderingContext2D.prototype.fillText;
  CanvasRenderingContext2D.prototype.fillText=function(t,...r){return pintar.call(this,typeof t==="string"?traducir(t):t,...r)};
}
const DAYS=["dom","lun","mar","mié","jue","vie","sáb"];
const parse=s=>{const m=/^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d)$/.exec(s||"");return m?new Date(+m[1],m[2]-1,+m[3],+m[4],+m[5]):null};
const fmt=s=>{const d=parse(s);return d?DAYS[d.getDay()]+" "+String(d.getHours()).padStart(2,"0")+":"+String(d.getMinutes()).padStart(2,"0"):"—"};
const AST={trabajando:["Trabajando","#3ddc84"],prueba:["Corriendo pruebas","#5aa9ff"],parada:["Parada","#c9b458"],espera:["Esperando entrar","#a59fc4"],esperando:["Esperando","#e8b84a"],firma:["Tu firma","#ffa53d"],pregunta:["Te pregunta","#ffa53d"],libre:["Libre","#9aa3a0"],coordina:["Coordinando","#ff6fc0"],inactiva:["Inactiva","#6b6f6e"],cerrar:["Terminado, falta cerrar","#7fc8a9"]};
const SHIRT=["#c2569b","#2f9e6a","#3b7ddd","#e08a1e","#7a5cc7","#d65a4a"];
let agents,items,meta;
// Con el tablero en el sitio (historia 8.342) la foto llega sin las filas del tablero y el tablero aparte, en
// `tableroVista`: la oficina local los junta para dibujar, y todo lo de abajo (el kanban, «Te toca», las tablas y la sala)
// cuenta la unión. Una fila cuyo número ya trae una tarjeta de sesión no se repite. En Oficinas no se junta: cada oficina
// dice lo suyo y el tablero se dibuja una vez, aparte
// una tarjeta que junta varias filas lleva sus números en `numero`, separados por « · » (cardNumbers de tables.js)
const numerosDe=n=>typeof n==="string"?n.split(" · ").map(x=>x.trim()).filter(x=>x&&x!=="sin número"):[];
const TABLA_IDS={hoy:[["curso","En curso"],["firma","Tu firma"],["entrando","Esperan entrar"],["hechos","Terminados hoy"]],pendientes:[["sinEmpezar","Sin sesión"]]};
function cruceDe(K,k){const n=id=>(((K.columnas||[]).find(c=>c.id===id)||{}).tarjetas||[]).filter(t=>t.local!==true).length;
  const dice=TABLA_IDS[k].map(([id,nombre])=>n(id)+" "+nombre.toLowerCase()).join(" · ")+(k==="pendientes"?" · "+((K.medioCamino||[]).length)+" a medio camino":"");
  return "Agrupa por tema: una fila puede juntar varios trabajos. En el kanban, de a uno: "+dice+"."}
function conTablero(d){const V=d&&d.tableroVista;if(!V||!d.kanban)return d;
  const K=d.kanban,ya=new Set([...(K.columnas||[]).flatMap(c=>c.tarjetas||[]),...(K.anteriores||[])].flatMap(t=>numerosDe(t.numero)));
  const nueva=t=>!ya.has(t.numero),filaNueva=r=>!(r.trabajos||[]).length||(r.trabajos||[]).some(w=>!ya.has(w.numero));
  const columnas=(K.columnas||[]).map(c=>{const v=(V.columnas||[]).find(x=>x.id===c.id);return {...c,tarjetas:[...(c.tarjetas||[]),...((v&&v.tarjetas)||[]).filter(nueva)]}});
  const kanban={...K,columnas,anteriores:[...(K.anteriores||[]),...(V.anteriores||[]).filter(nueva)],linea:[K.linea,V.linea].filter(Boolean).join(" · "),...(V.pronostico?{pronostico:V.pronostico}:{}),...(V.escrito?{escrito:V.escrito}:{})};
  const m=d.meta||{},teToca=[...(m.teToca||[]),...(V.teToca||[]).filter(t=>!(m.teToca||[]).includes(t))],tocaAviso=[m.tocaAviso,...(V.tocaAviso||[])].filter(Boolean).join(" · ");
  const T=d.tablas||{},VT=V.tablas||{},tablas={...T};
  ["hoy","pendientes"].forEach(k=>{if(!T[k]&&!VT[k])return;const t=T[k]||VT[k];tablas[k]={...t,filas:[...((T[k]&&T[k].filas)||[]),...((VT[k]&&VT[k].filas)||[]).filter(filaNueva)],cruce:cruceDe(kanban,k)}});
  if(VT.hechos)tablas.hechos={...(T.hechos||VT.hechos),filas:[...((T.hechos&&T.hechos.filas)||[]),...(VT.hechos.filas||[])]};
  return {...d,kanban,meta:{...m,teToca,...(tocaAviso?{tocaAviso}:{})},tablas};}
function setData(d){DATA=conTablero(d||{});agents=DATA.agents||[];items=DATA.items||[];meta=DATA.meta||null}
// el enlace al sitio sale sólo de lo que armó office.js, nunca de un mensaje del WebSocket, y sólo si es web
const SITE=(()=>{try{const u=new URL(RAIZ.dataset.site||"");return u.protocol==="https:"||u.protocol==="http:"?u.href:null}catch(e){return null}})();
setData(DATA);
// el fin lo calcula office.js una vez por sesión: la etiqueta, la tarjeta, el detalle, el panel y la tabla dicen lo mismo
const finTxt=a=>a.fin||null;
// el pie de «Las sesiones» explica «Prometido» y el color de la diferencia: sólo sale si alguna sesión muestra uno
const conPrometido=lista=>(lista||[]).some(a=>!!(a&&(a.estimadaIso||(finTxt(a)&&finTxt(a).dif))));
// los pendientes: cinco columnas siempre, del estado real y del tablero de la coordinadora. Todo va como texto, nunca como HTML
// cómo va una tarjeta de «En curso», de lo que ya dice su hora: lo calcula la oficina, con su margen de 15 minutos. Sin hora, nada.
// «Pasada de la hora» es sólo la que pasó el pronóstico de su paso; la que va en hora en su paso pero tarde contra lo
// prometido al arrancar, que puede ser de ayer, va «Atrasada»
function estadoDeHora(i){const h=i.hora||"";if(i.espera||/^espera\b|parada/.test(h))return ["Esperando","#d19a00"];if(/se pasó|estaba para/.test(h))return ["Pasada de la hora","#e5534b"];if(/tarde$/.test(h))return ["Atrasada","#d19a00"];if(/en hora|antes$/.test(h))return ["En hora","#2fa866"];return null}
// la línea plegada de las historias de tus proyectos en «Sin sesión»: lo abierto sigue abierto con cada foto nueva
const historiasAbiertas=new Set();
function renderBoard(){const body=document.getElementById(renderBoard.destino||"boardBody"),k=DATA.kanban,t=DATA.tablero,KC={firma:"#ffa53d",curso:"#5aa9ff",entrando:"#a59fc4",sinEmpezar:"#9aa3a0",hechos:"#3ddc84"};body.replaceChildren();
  if(!k)return;
  // la línea de arriba se arma sola de las tarjetas; el tablero viejo sólo suma si quedó viejo
  const top=el("p","sum");top.textContent=(k.linea||k.escrito||"")+(t&&/\(vieja\)$/.test(k.escrito||"")?" (vieja)":"");if(top.textContent)body.appendChild(top);
  // las historias abiertas en main del proyecto de la coordinadora, con su proyecto y de cuándo es el dato
  const A=k.abiertas;if(A&&A.linea){body.appendChild(el("p","sum abiertas",(A.principal?A.principal.nombre+" · ":"")+A.linea));if(A.hora)body.appendChild(el("p","none",A.hora));}
  const cols=el("div","cols");
  // «Sin sesión» no cuenta las historias plegadas: tienen su propio número en su línea. En «Terminados hoy» las cerradas en main sí cuentan.
  // El número es el de lo que se ve (una tarjeta con varias firmas cuenta cada una, como la pared); las de otro proyecto
  // cuentan y se nombran aparte
  (k.columnas||[]).forEach(c=>{const col=el("div","col"),list=c.tarjetas||[];col.style.setProperty("--k",KC[c.id]||"var(--line)");const vis=list.filter(i=>c.id!=="sinEmpezar"||i.local!==true),otros=vis.filter(i=>i.otro).length,n=vis.reduce((s,i)=>s+(Number.isInteger(i.cuenta)&&i.cuenta>0?i.cuenta:1),0);col.appendChild(el("h3",null,c.nombre+" · "+n+(otros?" ("+otros+" de otro proyecto)":"")));
    if(c.nota)col.appendChild(el("p","none",c.nota));
    // si las historias de tus proyectos no se pudieron leer, o la lectura es vieja, «Sin sesión» lo dice
    const notaHistorias=c.id==="sinEmpezar"&&DATA.kanban.historias?DATA.kanban.historias.nota:"";if(notaHistorias)col.appendChild(el("p","none",notaHistorias));
    if(!list.length)col.appendChild(el("p","none","Nada"));
    // en «Sin sesión», las tarjetas de historia de tus proyectos van juntas en una línea que se abre, después de las demás
    const plegadas=c.id==="sinEmpezar"?list.filter(i=>i.local===true):[];
    const tarjeta=(i,dest)=>{const card=el("div","item abre"),tit=el("b","una-linea",i.titulo||"");tit.setAttribute("translate","no");tit.title=i.titulo||"";if(typeof i.numero==="string"){card.setAttribute("data-numero",i.numero);card.appendChild(el("span","num",i.numero));if(typeof numeroMarcado==="string"&&numerosDe(i.numero).includes(numeroMarcado))card.classList.add("marcada")}card.tabIndex=0;card.setAttribute("role","button");card.onclick=()=>{if(!String(window.getSelection?getSelection():""))abrirTarjeta(i,card);};card.onkeydown=e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();abrirTarjeta(i,card);}};card.appendChild(tit);const line=[i.quien,i.hora,i.grupo].filter(Boolean).join(" · "),quienEs=(DATA.agents||[]).find(a=>a.nombre===String(i.quien||"").split(" · ")[0]),mod=quienEs&&(quienEs.modelo||quienEs.esfuerzo)?(quienEs.modelo||"sin dato")+" · "+(quienEs.esfuerzo||"sin dato"):"";if(mod){const sm=el("span","m mod",mod);if(quienEs.modeloCompleto)sm.title=quienEs.modeloCompleto;card.appendChild(sm)}if(line)card.appendChild(el("span","m",line));const eh=c.id==="curso"&&estadoDeHora(i);if(eh){card.style.setProperty("--k",eh[1]);card.appendChild(el("span","estado-hora",eh[0]))}
      [i.espera?"Espera "+i.espera+".":"",i.marca,i.motivo,i.nota,i.ficha&&i.ficha.linea].forEach(v=>{if(v)card.appendChild(v===i.nota?Object.assign(el("span","n",v),{translate:false}):el("span","n",v))});if(i.mano)card.appendChild(el("span","mano "+i.mano,"✋ "+(i.mano==="coordinadora"?"Espera a la Coordinadora":"Espera tu firma")));dest.appendChild(card)};
    list.filter(i=>!plegadas.includes(i)).forEach(i=>tarjeta(i,col));
    if(plegadas.length){const linea=el("button","plegadas","Historias de tus proyectos · "+plegadas.length),caja=el("div","plegadas-lista");linea.type="button";plegadas.forEach(i=>tarjeta(i,caja));
      const pintar=()=>{const abierta=historiasAbiertas.has(c.id);caja.hidden=!abierta;linea.setAttribute("aria-expanded",String(abierta))};
      linea.onclick=()=>{if(historiasAbiertas.has(c.id))historiasAbiertas.delete(c.id);else historiasAbiertas.add(c.id);pintar()};pintar();col.appendChild(linea);col.appendChild(caja);}
    // «Terminados hoy» es sólo lo de hoy: lo de otros días, la tabla «Hechos», se abre debajo con «N anteriores»
    const viejas=c.id==="hechos"&&DATA.tablas&&DATA.tablas.hechos?DATA.tablas.hechos.filas||[]:[];
    if(viejas.length){const mas=el("button","none anteriores",viejas.length+(viejas.length===1?" anterior":" anteriores"));mas.type="button";mas.setAttribute("aria-expanded","false");const lista=el("div","anteriores-lista");lista.hidden=true;
      viejas.forEach(f=>{const it=el("div","item");it.appendChild(el("b","una-linea",f.grupo||""));const m=[f.que,f.col].filter(Boolean).join(" · ");if(m)it.appendChild(el("span","m",m));lista.appendChild(it)});
      mas.onclick=()=>{lista.hidden=!lista.hidden;mas.setAttribute("aria-expanded",String(!lista.hidden))};col.appendChild(mas);col.appendChild(lista);}
    cols.appendChild(col);});
  body.appendChild(cols);
}
// el flujo: desde
// La vista «Flujo»: seis cajas en fila (Por empezar y las cinco del recorrido), cada una con cuántas historias hay ahí y
// cuántas esperan una de tus tres firmas; abajo, las historias de la caja elegida. Sólo muestra: las firmas se dan en la
// sesión, y los únicos botones son las cajas. En el sitio no llega «Por empezar»: son historias de la máquina que las lee.
// Todo va como texto, nunca como HTML
const CAJA_COLOR={porEmpezar:"#9aa3a0",validar:"#8a7ff0",planear:"#3b82f6",programar:"#2f9e6a",revisar:"#a371f7",cerrar:"#3ddc84",sinPipeline:"#6cb6ff"};
// la caja elegida sigue elegida con cada foto nueva; sin elegir, la primera que espera tu firma o la primera con historias
let cajaElegida=null;
const historiasTxt=n=>n===1?"1 historia":n+" historias";
const esperanTxt=n=>n===1?"1 espera tu firma":n+" esperan tu firma";
function cajasDelFlujo(f){const pe=f.porEmpezar;
  return [{id:"porEmpezar",nombre:"Por empezar",pasos:["Historias listas sin ninguna sesión"],cantidad:pe?pe.cantidad:null,firmas:null,historias:pe?pe.historias||[]:null,nota:pe?pe.nota||"":""},...(f.cajas||[])]}
// «Sin pipeline»: el trabajo en curso sin ejecución del pipeline (el modo ágil, una fila del tablero), de las mismas tarjetas
// de «En curso» del kanban. No es un paso del recorrido: va aparte, sin flecha (T-538)
const trabajosTxt=n=>n===1?"1 trabajo":n+" trabajos";
function cajaSinPipeline(f){const s=f.sinPipeline;return s?{id:"sinPipeline",nombre:"Sin pipeline",pasos:["En curso, sin ejecución del pipeline"],cantidad:s.cantidad,firmas:null,historias:s.trabajos||[],trabajos:true}:null}
// el renglón de cada columna del kanban: cuánto de ella cuenta Flujo y cuánto no, para que se vea que los números cierran
const CIERRE_PARTES={curso:["con pipeline","sin pipeline"],firma:["firmas del pipeline (plan, hallazgos o pull request)","otras firmas y permisos"],entrando:["ejecuciones del pipeline","pedidos sin pipeline"]};
function lineaCierre(c){const p=CIERRE_PARTES[c.id]||["de Flujo","otras"];return c.nombre+" en el kanban: "+c.total+" = "+c.delFlujo+" "+p[0]+" + "+(c.total-c.delFlujo)+" "+p[1]}
function renderFlujo(){const sec=document.getElementById("flujo"),f=DATA.flujo;if(!sec)return;sec.replaceChildren();if(!f)return;
  const cajas=cajasDelFlujo(f),sinP=cajaSinPipeline(f),n=f.firmas||0;
  sec.appendChild(el("p","intro","El recorrido de una historia con ejecución del pipeline, de punta a punta. Cada caja dice cuántas historias están en ese paso ahora; «Sin pipeline», el trabajo en curso sin ejecución (el modo ágil o una fila del tablero). Tocá una caja para ver cuáles son."));
  const total=el("p","total"+(n?" pide":""));total.appendChild(el("b",null,n?(n===1?"1 historia espera tu firma":n+" historias esperan tu firma"):"Ninguna historia espera tu firma"));if(f.firmasLinea)total.appendChild(el("span",null,f.firmasLinea));sec.appendChild(total);
  sec.appendChild(el("p","none","Acá cuentan sólo las tres firmas del pipeline: el plan, los hallazgos y el pull request. La columna «Tu firma» del kanban suma también las demás firmas y permisos."));
  sec.appendChild(el("h3","titulo-cajas","Dónde está cada historia"));
  const elegida=cajaElegida||(cajas.find(c=>c.firmas>0)||cajas.find(c=>c.id!=="porEmpezar"&&c.cantidad>0)||{}).id||null;
  const fila=el("div","cajas");
  cajas.forEach((c,i)=>{const b=el("button","caja");b.type="button";b.style.setProperty("--k",CAJA_COLOR[c.id]||"var(--line)");b.setAttribute("data-caja",c.id);b.setAttribute("aria-pressed",String(c.id===elegida));
    b.appendChild(el("h3",null,c.nombre));
    const cifra=el("span","cifra");cifra.appendChild(el("span","cuenta",c.cantidad==null?"—":String(c.cantidad)));cifra.appendChild(el("span",null,c.cantidad==null?"Se ve en la oficina local":c.cantidad===1?"historia":"historias"));b.appendChild(cifra);
    b.appendChild(el("span","pasos",(c.pasos||[]).join(" · ")));
    b.appendChild(c.firmas==null?el("span","marca","Sin firmas en este paso"):c.firmas?el("span","marca pide","✋ "+esperanTxt(c.firmas)):el("span","marca","Nada espera tu firma"));
    if(i<cajas.length-1){const fl=el("span","flecha","→");fl.setAttribute("aria-hidden","true");b.appendChild(fl)}
    b.onclick=()=>{cajaElegida=c.id;renderFlujo()};fila.appendChild(b)});
  if(sinP){const b=el("button","caja aparte");b.type="button";b.style.setProperty("--k",CAJA_COLOR.sinPipeline);b.setAttribute("data-caja",sinP.id);b.setAttribute("aria-pressed",String(sinP.id===elegida));
    b.appendChild(el("h3",null,sinP.nombre));
    const cifra=el("span","cifra");cifra.appendChild(el("span","cuenta",String(sinP.cantidad)));cifra.appendChild(el("span",null,sinP.cantidad===1?"trabajo":"trabajos"));b.appendChild(cifra);
    b.appendChild(el("span","pasos",sinP.pasos.join(" · ")));b.appendChild(el("span","marca","Fuera del recorrido"));
    b.onclick=()=>{cajaElegida=sinP.id;renderFlujo();};fila.appendChild(b);}
  sec.appendChild(fila);
  if((f.cierre||[]).length){const ci=el("div","cierre");ci.appendChild(el("h3",null,"Cómo cierra con el kanban"));f.cierre.forEach(c=>ci.appendChild(el("p",null,lineaCierre(c))));sec.appendChild(ci);}
  const c=[...cajas,sinP].filter(Boolean).find(x=>x.id===elegida);
  if(c){const lista=el("div","lista-flujo");lista.style.setProperty("--k",CAJA_COLOR[c.id]||"var(--line)");
    const h=el("h3",null,c.nombre+" · "+(c.cantidad==null?"Se ve en la oficina local":c.trabajos?trabajosTxt(c.cantidad):historiasTxt(c.cantidad)));if(c.firmas)h.appendChild(el("small",null,esperanTxt(c.firmas)));lista.appendChild(h);
    if(c.historias==null)lista.appendChild(el("p","none","Se ve en la oficina local"));
    else if(!c.historias.length)lista.appendChild(el("p","none",c.nota||(c.trabajos?"Ningún trabajo en curso sin pipeline ahora.":"Ninguna historia en este paso ahora.")));
    (c.historias||[]).forEach(x=>{const it=el("div","historia"+(x.firma?" pide":""));it.appendChild(Object.assign(el("b",null,x.titulo||""),{translate:false}));
      const m=[x.quien,x.paso?"ahora: "+x.paso:"",x.nota].filter(Boolean).join(" · ");if(m)it.appendChild(el("span","m",m));
      if(x.firma)it.appendChild(el("span","firma","✋ Espera tu firma: "+x.firma));lista.appendChild(it)});
    if(c.id==="porEmpezar"&&c.nota&&c.historias&&c.historias.length)lista.appendChild(el("p","none",c.nota));
    if(c.id==="porEmpezar")lista.appendChild(el("p","none","Son las historias que el kanban pliega en «Sin sesión», con su propio número: la cuenta de esa columna no las suma."));
    if(c.trabajos)lista.appendChild(el("p","none","Las mismas tarjetas que el kanban tiene en «En curso» sin una ejecución del pipeline."));
    lista.appendChild(el("p","none","Sólo para leer: las firmas se dan en la sesión, como siempre."));sec.appendChild(lista);}
  sec.appendChild(el("p","none","Cuentan las historias de las sesiones de la máquina de esta oficina. Cada una está en la caja del paso en que va su ejecución; cuando avanza, cambia de caja con la foto siguiente."));}
// el flujo: hasta
// lo que de verdad quedó sin terminar, en las dos vistas, con qué hacer con cada cosa. Sin nada que decir, no aparece
function renderHalfway(){const sec=document.getElementById("halfway"),k=DATA.kanban||{},half=k.medioCamino||[];sec.replaceChildren();sec.hidden=!half.length&&!k.medioCaminoNoSe;if(sec.hidden)return;
  sec.appendChild(el("h2",null,"A medio camino"));
  if(k.medioCaminoLeido)sec.appendChild(el("p","none",k.medioCaminoLeido));
  half.forEach(i=>{const card=el("div","item");card.appendChild(Object.assign(el("b",null,i.titulo),{translate:false}));card.appendChild(el("span","n",i.accion));sec.appendChild(card)});
  if(k.medioCaminoNoSe)sec.appendChild(el("p","none",k.medioCaminoNoSe))}
// las esperas en sus tres grupos: van fuera de lo que se pliega, que sin nada en «Te toca» no se puede abrir
const GRUPOS_ESPERA=[["dueno","Esperan al dueño"],["main","Esperan a main"],["sesion","Esperan a otra sesión"]];
function renderEsperan(esperan){const e=document.getElementById("esperan");e.replaceChildren();GRUPOS_ESPERA.forEach(([k,t])=>{const l=(esperan&&esperan[k])||[];if(!l.length)return;e.appendChild(el("h3",null,t));const u=el("ul");l.forEach(x=>u.appendChild(el("li",null,x)));e.appendChild(u)});e.hidden=!e.children.length}
// ── Lo que te necesita, sólo en la oficina local: cada cosa con qué hace falta, dónde se contesta, por qué sólo vos (su ficha,
// si la tiene) y la opción recomendada, si alguien la anotó. Sólo una espera en texto se contesta acá, con un mensaje de la
// oficina; una firma, un cuadro o lo del tablero dicen dónde se contestan. En el sitio no está.
const NECESITA_CLASE={firma:"Firma",cuadro:"Cuadro",espera:"Espera",tablero:"Del tablero"};
const descartadas=new Set();
// cada cosa conserva su renglón mientras siga en la foto: lo que estás escribiendo y en qué va lo mandado no se pierden
// cuando llega otra foto
const renglonesNecesita=new Map();
const claveNecesita=i=>i.clase+"\u0000"+(i.quien||"")+"\u0000"+i.que;
const huellaNecesita=i=>JSON.stringify([i.donde,i.porque||"",i.recomendada||"",Boolean(LIVE)]);
function renglonNecesita(i){const li=el("li","necesita-item");li.dataset.clase=i.clase;li.dataset.huella=huellaNecesita(i);
  li.append(el("p","necesita-que",(NECESITA_CLASE[i.clase]||"Pendiente")+(i.quien?" · "+i.quien:"")+": "+i.que),el("p","m","Dónde se contesta: "+i.donde));
  if(i.porque)li.append(el("p","m","Por qué sólo vos: "+i.porque));
  li.append(el("p","m",i.recomendada?"Recomendada: "+i.recomendada:"Sin una opción recomendada anotada."));
  if(i.clase==="espera"&&LIVE){const a=(agents||[]).find(x=>x.nombre===i.quien)||{};
    campoMandar(i.quien,{recibe:a.recibe,motivo:null,cuadro:false},n=>li.append(n),{responde:"espera"},()=>{descartadas.add(claveNecesita(i));pintarNecesita()})}
  else if(i.clase==="espera")li.append(el("p","m","Para contestarla desde acá, abrí la oficina viva con /office."));
  return li}
function pintarNecesita(){const sec=document.getElementById("necesita");if(!sec)return;
  if(CON_OFICINAS){sec.remove();return}
  const lista=document.getElementById("necesitaLista");sec.hidden=false;
  const todas=(meta&&meta.teNecesita)||[];
  const vivas=new Set(todas.map(claveNecesita));for(const k of [...descartadas])if(!vivas.has(k))descartadas.delete(k);
  const items=todas.filter(i=>!descartadas.has(claveNecesita(i)));
  for(const k of [...renglonesNecesita.keys()])if(!items.some(i=>claveNecesita(i)===k))renglonesNecesita.delete(k);
  if(!items.length){lista.replaceChildren(el("li","nada","Nada te espera."));return}
  // un renglón que cambió se arma de nuevo, salvo que tenga algo escrito: eso no se pisa
  const escrito=li=>[...li.querySelectorAll("textarea")].some(t=>t.value.trim());
  const orden=items.map(i=>{const k=claveNecesita(i);let li=renglonesNecesita.get(k);
    if(!li||(li.dataset.huella!==huellaNecesita(i)&&!escrito(li))){li=renglonNecesita(i);renglonesNecesita.set(k,li)}return li});
  const antes=[...lista.children];
  if(antes.length!==orden.length||antes.some((n,j)=>n!==orden[j]))lista.replaceChildren(...orden)}
// cuántas líneas del tablero vencieron: va fuera de lo que se pliega, que sin nada pendiente no se puede abrir
function pintarAvisoToca(aviso){const p=document.getElementById("tocaAviso");p.hidden=!aviso;p.textContent=aviso||""}
function renderTop(){
  document.getElementById("stamp").textContent=meta?"Al día a las "+meta.actualizado+(meta.pedidosLeidos?" · pedidos leídos a las "+meta.pedidosLeidos:""):"";
  const site=document.getElementById("site");if(SITE){site.href=SITE;site.hidden=false}else{site.removeAttribute("href");site.hidden=true}
  const you=(meta&&meta.teToca)||[],ul=document.getElementById("youList");ul.replaceChildren();you.forEach(t=>ul.appendChild(el("li",null,t)));if(!you.length)ul.appendChild(el("li","nada","Nada por ahora: no hay firmas pendientes ni pedidos en el tablero."));
  renderEsperan(meta&&meta.esperan);
  pintarAvisoToca(meta&&meta.tocaAviso);
  pintarNecesita();
  const aus=document.getElementById("ausente"),au=meta&&meta.ausente;aus.hidden=!au;aus.textContent=au?au.linea:"";
  const tr=document.getElementById("trabado"),stuck=(meta&&meta.trabado)||[];tr.hidden=!stuck.length;tr.replaceChildren();if(stuck.length){tr.appendChild(el("h2",null,"Trabado"));stuck.forEach(g=>{tr.appendChild(el("h3",null,g.titulo));const u=el("ul");(g.filas||[]).forEach(f=>u.appendChild(el("li",null,f)));tr.appendChild(u)})}
  pintarResumen(you.length,stuck.reduce((n,g)=>n+(g.filas||[]).length,0));
  const tb=document.getElementById("rows");tb.replaceChildren();(DATA.rows||[]).forEach(r=>{const tr=el("tr");[r.work,r.state,r.end,r.session,r.folder].forEach(v=>tr.appendChild(el("td",null,v||"")));tb.appendChild(tr)});
  if(!(DATA.rows||[]).length){const tr=el("tr");const td=el("td",null,"Nadie trabaja en esta máquina.");td.colSpan=5;tr.appendChild(td);tb.appendChild(tr)}
  const fl=document.getElementById("freeLine"),free=(DATA.free||[]).length?"Libres: "+DATA.free.join(", "):"";fl.textContent=free;fl.hidden=!free;
  const nr=document.getElementById("noRead"),bad=(DATA.unreadable||[]).join(" · ");nr.textContent=bad?"No se pudo leer: "+bad:"";nr.hidden=!bad;
  renderBoard();renderTablas();renderFlujo();renderHalfway();pintarVista()}
// el trabajo se ve de a una vista, y la página recuerda la última: sólo esta persona y este navegador
// las etiquetas de la oficina: siempre, o sólo al pasar el mouse. Lo que pide atención se ve igual: la mano y el aro son del dibujo
const ETIQUETAS_KEY="office.etiquetas";
function etiquetasGuardadas(){try{return localStorage.getItem(ETIQUETAS_KEY)==="mouse"?"mouse":"siempre"}catch(e){return "siempre"}}
function guardarEtiquetas(v){try{localStorage.setItem(ETIQUETAS_KEY,v)}catch(e){/* sin dónde guardarla, vale hasta recargar */}}
function modoEtiquetas(v){document.querySelectorAll(".stage").forEach(s=>s.classList.toggle("solo-mouse",v==="mouse"))}
document.querySelectorAll('input[name="etiquetas"]').forEach(r=>{r.checked=r.value===etiquetasGuardadas();r.onchange=()=>{guardarEtiquetas(r.value);modoEtiquetas(r.value)}});modoEtiquetas(etiquetasGuardadas());
const VISTA_KEY="office.vista";
// el bloque de arriba, en una línea que se abre al tocarla: destaca si algo te toca, y sin nada no hay qué abrir
const RESUMEN_KEY="office.resumenAbierto";
function resumenGuardado(){try{return localStorage.getItem(RESUMEN_KEY)==="1"}catch(e){return false}}
function guardarResumen(v){try{localStorage.setItem(RESUMEN_KEY,v?"1":"0")}catch(e){/* sin dónde guardarlo, vale hasta recargar */}}
let resumenAbierto=resumenGuardado();
function lineaResumen(toca,trabados){const vacio=!toca&&!trabados;return{texto:vacio?"Nada por ahora":"Te toca: "+toca+" · Trabado: "+trabados,pide:toca>0,vacio}}
function pintarResumen(toca,trabados){const r=lineaResumen(toca,trabados),b=document.getElementById("resumenLinea"),abierto=resumenAbierto&&!r.vacio;
  document.getElementById("resumen").classList.toggle("pide",r.pide);b.disabled=r.vacio;b.setAttribute("aria-expanded",String(abierto));b.replaceChildren(...(r.vacio?[]:[el("span",null,abierto?"▾":"▸")]),document.createTextNode(r.texto));document.getElementById("resumenListas").hidden=!abierto;
  b.onclick=()=>{resumenAbierto=!resumenAbierto;guardarResumen(resumenAbierto);pintarResumen(toca,trabados)}}
function vistaGuardada(){try{const v=localStorage.getItem(VISTA_KEY);return v==="kanban"||v==="tablas"||v==="flujo"?v:null}catch(e){return null}}
function guardarVista(v){try{localStorage.setItem(VISTA_KEY,v)}catch(e){/* sin dónde guardarla, vale hasta recargar */}}
let vista=vistaGuardada()||"tablas";
function pintarVista(){const hay=Boolean(DATA.tablas),k=Boolean(DATA.kanban),f=Boolean(DATA.flujo),v=vista==="flujo"&&f?"flujo":vista==="kanban"&&k||!hay?"kanban":"tablas";
  document.getElementById("tablas").hidden=v!=="tablas"||!hay;document.getElementById("board").hidden=v!=="kanban"||!k;
  const fl=document.getElementById("flujo");if(fl)fl.hidden=v!=="flujo";
  document.getElementById("trabajo").hidden=!hay&&!k&&!f;
  document.querySelectorAll('input[name="vista"]').forEach(i=>{i.checked=i.value===v})}
document.querySelectorAll('input[name="vista"]').forEach(i=>i.addEventListener("change",()=>{if(!i.checked)return;vista=i.value;guardarVista(vista);pintarVista()}));
// «¿cómo va la T-41?»: «T-41» o «41» pasa al kanban, marca la tarjeta y la abre; si no está, lo dice debajo del campo
// el número buscado sigue marcado aunque llegue una foto nueva y el kanban se vuelva a dibujar
var numeroMarcado="";
function numeroBuscado(t){const m=/^\s*(?:t-)?([1-9]\d*)\s*$/i.exec(String(t||""));return m?"T-"+m[1]:""}
function buscarTarea(texto){const aviso=document.getElementById("buscarAviso"),n=numeroBuscado(texto);aviso.textContent="";
  if(!n){aviso.textContent="Escribí un número, como T-41 o 41.";return}
  const tarjetas=((DATA.kanban&&DATA.kanban.columnas)||[]).flatMap(c=>c.tarjetas||[]),i=tarjetas.find(t=>numerosDe(t.numero).includes(n));
  // una terminada otro día no está en las columnas: se abre su detalle
  if(!i){const vieja=((DATA.kanban&&DATA.kanban.anteriores)||[]).find(t=>numerosDe(t.numero).includes(n));if(vieja){abrirTarjeta(vieja,document.activeElement);return}aviso.textContent="La "+n+" no está en el tablero.";return}
  numeroMarcado=n;vista="kanban";guardarVista(vista);pintarVista();
  const card=document.querySelector('#boardBody [data-numero~="'+n+'"]');document.querySelectorAll("#boardBody .marcada").forEach(x=>x.classList.remove("marcada"));
  if(card){card.classList.add("marcada");card.scrollIntoView({block:"center"})}abrirTarjeta(i,card)}
{const f=document.getElementById("buscar");if(f)f.addEventListener("submit",e=>{e.preventDefault();buscarTarea(document.getElementById("buscarTarea").value)});}
// los dos resúmenes por tema, con la hora en que se armaron. Un tema se abre y muestra sus trabajos, y sigue abierto con la foto
// nueva. Todo va como texto, nunca como HTML
const temasAbiertos=new Set();
// las tablas plegadas de entrada: «Hechos» muestra cuántos son y se abre al tocarlo; sigue como se dejó con la foto nueva
const tablasAbiertas=new Set();
// en Oficinas, las tablas de una oficina cuentan sólo lo suyo, y el tablero del equipo va aparte, arriba. Su
// «Pendientes» vacío no dice «No hay pendientes» si el tablero del equipo está a la vista: contradiría su «Pendientes: N»
// `tableroCargado`: en Oficinas, el tablero del equipo está a la vista y con sus filas (no «el sitio no tiene tablero» ni
// «no pudo leerlo»). Lo anota sólo `marcarTablero`, que dice si cambió: la tabla de la oficina elegida se redibuja con el
// texto nuevo. En la oficina local queda siempre en false
var tableroCargado=false;
function marcarTablero(V){const antes=tableroCargado;tableroCargado=CON_OFICINAS&&Boolean(V&&!V.estado);return antes!==tableroCargado}
function vacioDe(k,vacio,destino){
  if(!destino&&k==="pendientes"&&tableroCargado)return"Ninguno en esta oficina: los del equipo están en «El tablero del equipo», arriba.";
  return vacio||"Nada"}
function renderTablas(){const sec=document.getElementById(renderTablas.destino||"tablas"),ts=DATA.tablas,activo=document.activeElement,foco=activo&&activo.dataset?activo.dataset.tema:null;sec.replaceChildren();if(!ts)return;
  ["hoy","pendientes","hechos"].forEach(k=>{const t=ts[k];if(!t)return;const d=el("div","una"),filas=t.filas||[],plegable=k==="hechos"&&filas.length>0,abierta=!plegable||tablasAbiertas.has(k);
    // el título de una tabla plegada es el botón que la abre, con cuántas filas tiene
    if(plegable){const h=el("h2"),pb=el("button","plegar",t.titulo+" · "+filas.length);pb.type="button";pb.setAttribute("aria-expanded",String(abierta));pb.addEventListener("click",()=>{if(tablasAbiertas.has(k))tablasAbiertas.delete(k);else tablasAbiertas.add(k);renderTablas()});h.appendChild(pb);d.appendChild(h);if(!abierta){sec.appendChild(d);return;}}
    else d.appendChild(el("h2",null,t.titulo));
    d.appendChild(el("span","escrito",[t.escrito,t.cruce].filter(Boolean).join(" · ")));
    // los avisos de la lectura de las historias de tus proyectos van abajo, haya filas o no
    const pie=()=>(t.pie||[]).forEach(p=>d.appendChild(el("p","none",p)));
    if(!filas.length){d.appendChild(el("p","none",vacioDe(k,t.vacio,renderTablas.destino)));pie();sec.appendChild(d);return;}
    // cada fila va cerrada, en una línea: lo que no entra se corta y se lee entero al abrirla (o al pasar el mouse)
    const celda=v=>{const c=el("td",null,v||"");c.title=v||"";return c};
    const tb=el("table"),hd=el("tr");t.columnas.forEach(c=>hd.appendChild(el("th",null,c)));const th=el("thead");th.appendChild(hd);tb.appendChild(th);const bd=el("tbody");let seccion="";
    filas.forEach(r=>{const tr=el("tr");
      // las filas de tus proyectos van después de las de tema, bajo su título
      if((r.seccion||"")!==seccion){seccion=r.seccion||"";if(seccion){const st=el("tr","seccionFila"),sh=el("th",null,seccion);sh.colSpan=3;st.appendChild(sh);bd.appendChild(st);}}
      // una fila sola del tablero (sin tema) trae su número: dos filas sin tema no se abren juntas
      const id=k+"|"+seccion+"|"+(r.fila||r.grupo);
      if(!(r.trabajos||[]).length){tr.className="filaSuelta";[r.grupo,r.que,r.col].forEach(v=>tr.appendChild(celda(v)));
        const pintarSuelta=()=>{tr.dataset.abierta=temasAbiertos.has(id)?"1":""};
        tr.addEventListener("click",()=>{if(temasAbiertos.has(id))temasAbiertos.delete(id);else temasAbiertos.add(id);pintarSuelta()});pintarSuelta();bd.appendChild(tr);return;}
      const b=el("button","temaBoton",r.grupo),primera=el("td"),det=el("tr","temaTrabajos"),dd=el("td"),ul=el("ul");
      b.type="button";b.dataset.tema=id;primera.title=r.grupo||"";primera.appendChild(b);tr.className="temaFila";tr.appendChild(primera);[r.que,r.col].forEach(v=>tr.appendChild(celda(v)));
      r.trabajos.forEach(w=>{const li=el("li");if(typeof w.numero==="string")li.appendChild(el("span","num",w.numero));li.appendChild(Object.assign(el("b",null,w.titulo),{translate:false}));li.appendChild(el("span",null,[w.quien,w.como].filter(Boolean).join(" · ")));ul.appendChild(li)});
      dd.colSpan=3;dd.appendChild(ul);det.appendChild(dd);
      const pintar=()=>{const abierta=temasAbiertos.has(id);det.hidden=!abierta;tr.dataset.abierta=abierta?"1":"";b.setAttribute("aria-expanded",String(abierta))};
      tr.addEventListener("click",()=>{if(temasAbiertos.has(id))temasAbiertos.delete(id);else temasAbiertos.add(id);pintar()});pintar();
      bd.appendChild(tr);bd.appendChild(det);if(foco===id)b.focus();});
    tb.appendChild(bd);const w=el("div","table");w.appendChild(tb);d.appendChild(w);pie();sec.appendChild(d);})}
function renderCrew(){const crew=document.getElementById("crew");document.getElementById("foot").hidden=!conPrometido(agents);pintarTarjetas(crew,agents,abrirSesion);renderCerradas(cerradasJunto(crew),DATA.cerradas||[])}
// «Cerradas», al final de «Las sesiones»: las de Claude cuyo proceso ya no existe. «Quitar» borra su archivo de estado y
// está sólo en la oficina viva de la máquina: en el sitio la foto no trae el id
function cerradasJunto(crew){let g=crew.nextElementSibling;if(!g||!g.classList.contains("cerradas-grupo")){g=el("div","cerradas-grupo");crew.after(g)}return g}
function renderCerradas(g,lista){g.replaceChildren();g.hidden=!lista.length;if(!lista.length)return;g.appendChild(el("h3",null,"Cerradas"));lista.forEach(c=>{const fila=el("div","cerrada");fila.appendChild(el("b",null,c.nombre||""));fila.appendChild(el("small",null,horaDeSesion(c.ultimaNovedad)?"última novedad "+horaDeSesion(c.ultimaNovedad):"sin hora"));if(LIVE&&c.id){const b=el("button","quitar","Quitar");b.type="button";b.onclick=()=>quitarCerrada(c,b,fila);fila.appendChild(b)}g.appendChild(fila)})}
function quitarCerrada(c,b,fila){b.disabled=true;const viejo=fila.querySelector(".falla");if(viejo)viejo.remove();
  fetch("quitar?t="+encodeURIComponent(LIVE.token),{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({id:c.id})}).then(r=>r.status===204?null:r.json().catch(()=>null).then(d=>(d&&d.motivo)||"respondió "+r.status)).catch(()=>"la oficina no contestó")
    .then(motivo=>{if(motivo==null){b.textContent="Quitada";return}b.disabled=false;fila.appendChild(el("p","falla","No se pudo quitar: "+motivo+"."))})}
function pintarTarjetas(c,list,alTocar){c.replaceChildren();
  if(!list.length){c.appendChild(el("p","empty","No hay sesiones abiertas en esta máquina."));return}
  list.forEach((a,i)=>{const s=AST[a.estado]||[a.estado||"","#999"];const k=el("div","card");
    const h=el("h3");const d=el("span","dot");d.style.background=SHIRT[i%SHIRT.length];h.appendChild(d);h.appendChild(document.createTextNode(a.nombre||""));k.appendChild(h);
    const st=el("span","st",s[0]);const chips=el("div","chips");chips.appendChild(st);if(a.comoTrabaja&&a.comoTrabaja!==s[0])chips.appendChild(etiquetaComo(a.comoTrabaja,a.tarea));k.appendChild(chips);k.style.setProperty("--c",s[1]);
    pintarFicha(a,k,false);if(alTocar){k.classList.add("abre");k.tabIndex=0;k.setAttribute("role","button");k.onclick=e=>{if(!e.target.closest("button,summary,a"))alTocar(a,k)};k.onkeydown=e=>{if(e.target===k&&(e.key==="Enter"||e.key===" ")){e.preventDefault();alTocar(a,k)}};}c.appendChild(k);})}
// lo que se dice de una sesión, de un solo lugar: la tarjeta y el panel pintan esta lista y sólo cambia su estilo
// el número de una tarea del tablero; una fila escrita a mano sin numerar dice «sin número»
function numeroDe(i){return i&&typeof i.numero==="string"?i.numero:""}
// a quién espera la mano levantada: la que anotó la sesión, o el dueño si su pantalla espera una firma o una pregunta
function manoDe(a){return a&&(a.mano||(a.estado==="firma"||a.estado==="pregunta"?"dueno":null))}
// el globito que flota sobre quien espera: su ícono y su color, que es también el del aro del piso
function globoDe(m){return m==="coordinadora"?{icono:"⏳",color:"#1f6fff"}:m==="dueno"?{icono:"✋",color:"#ff7a00"}:null}
// con qué modelo y qué esfuerzo corre una sesión: «Opus 5.5 · High», con «sin dato» en lo que no se leyó; nada en la foto fija.
// El apodo lo pone la máquina (scripts/lib/model-nickname.js); el nombre completo viaja en `modeloCompleto`, para el title
function modeloDe(a){return a&&(a.modelo||a.esfuerzo)?(a.modelo||"sin dato")+" · "+(a.esfuerzo||"sin dato"):""}
function ficha(a,abiertos){const r=[],add=(k,v,x)=>{if(v!=null&&v!=="")r.push({k,v,...x})},hist=historiaDe(a);
  // la tarjeta lleva la historia en su etiqueta; el panel, en un renglón fijo junto al trabajo
  // abierto, sin historia ni título de una foto vieja, el renglón dice «sin dato»; la tarjeta chica no lo suma
  add("Trabajo",a.titulo);if(!hist)add("De la historia",a.historia);else if(abiertos)add("Historia",hist);if(abiertos&&!hist&&!a.historia)add("Historia","sin dato");add("Encargo",a.encargo);
  if(a.haciendoAhora)add("Haciendo ahora",a.haciendoAhora);else if(a.haciendo!==a.titulo&&!SOLO_COORDINA.test(a.haciendo||""))add("Haciendo",a.haciendo);
  if(a.agentesAhora)r.push({k:"",v:a.agentesAhora});
  // el renglón del paso de la ejecución, el mismo de /wip: la marca, el paso y su motivo
  add("Cómo va",a.renglon);add("Modo",a.modo);
  add("Última acción",a.ultimaAccion);add("Espera",a.espera);add("Parada",a.parada);add("Novedades",a.callada);
  if(a.mano)add("Mano levantada",[a.manoEtiqueta,a.manoPor].filter(Boolean).join(" · "));
  // por qué espera al dueño: propone, nunca firma
  if(a.ficha){add("Riesgo",a.ficha.riesgo);add("Pedido",a.ficha.pedido);add("Propuesta",a.ficha.accion);}
  if(abiertos||a.modelo||a.esfuerzo)add("Modelo",(a.modelo||"sin dato")+" · "+(a.esfuerzo||"sin dato"),{title:a.modeloCompleto||""});
  const ms=AST[a.mientrasEstado];add("Mientras tanto",a.mientras?a.mientras+(ms?" ("+ms[0].toLowerCase()+")":""):"");
  add("En pausa",a.enPausa);
  // quien espera a otro no da una hora: dice qué espera, o qué pasó con los pedidos que esperaba
  const f=finTxt(a),h=f?String(f.hora):"";if(h.startsWith("espera "))add("Espera",h.slice(7),{dif:f.dif,cls:f.cls});else if(/^El \d+ /.test(h))r.push({k:"",v:h});else if(f)add("Termina",f.hora,{dif:f.dif,cls:f.cls});
  add("Por qué",a.horaPorque);if(a.estimadaIso)add("Prometido",fmt(a.estimadaIso));
  if(a.avance!=null)add("Avance",a.avance+"%",{pct:a.avance});
  const tk=(DATA.tokens||{})[a.nombre];if(tk){if(tk.noMedido)add("Tokens","no medido");else{add("Contexto",tk.contexto);add("Tokens consumidos",tk.consumidos);if(tk.agentes)r.push({k:"",v:tk.agentes===1?"Incluye su agente":"Incluye sus "+tk.agentes+" agentes"});}}
  add("Carpeta",a.carpeta);return r;}
// la ficha dentro de `box`; los pasos van plegados en la tarjeta y abiertos en el panel
// El ícono de cómo trabaja: la forma alcanza para distinguirlos, sin color. Se arma con nodos y dibujos fijos, nunca con el
// texto de la foto. La coordinadora lleva la misma flecha de su estado; la de camino corto termina en una barra.
const AVION_ICONO=["path",{d:"M21 3 3 10.5l7 2.6L12.5 21zM21 3 10 13.1"}];
const SOLO_COORDINA=/^Coordina las sesiones de esta máquina\.?$/;
const COMO_ICONO={corto:["path",{d:"M3 12h11M10 7l5 5-5 5M20 6v12"}],historia:["path",{d:"M12 6c-2-1.5-5-2-8-2v14c3 0 6 .5 8 2 2-1.5 5-2 8-2V4c-3 0-6 .5-8 2zM12 6v14"}],otra:["circle",{cx:"12",cy:"12",r:"7"}]};
const COMO_SVG={viewBox:"0 0 24 24",fill:"none",stroke:"currentColor","stroke-width":"2.2","stroke-linecap":"round","stroke-linejoin":"round"};
function iconoComo(como){const s=document.createElement("span");s.className="ico";s.setAttribute("aria-hidden","true");const t=String(como||"");
  if(t==="Coordinando"){s.textContent="→";return s}
  const k=t==="Camino corto"?"corto":t.startsWith("Historia")?"historia":"otra";
  s.appendChild(dibujo(COMO_ICONO[k]));return s}
function dibujo(forma){const NS="http://www.w3.org/2000/svg",nodo=(tag,attrs)=>{const n=document.createElementNS(NS,tag);Object.entries(attrs).forEach(([a,v])=>n.setAttribute(a,v));return n},svg=nodo("svg",COMO_SVG);svg.appendChild(nodo(...forma));return svg}
// el globo de diálogo del botón de la conversación
const CHARLA_ICONO=["path",{d:"M4 5h16v11H10l-5 4v-4H4zM8 9h8M8 12h5"}];
function botonCharla(nombre,p){const b=el("button","verCharla"),s=el("span","ico");s.setAttribute("aria-hidden","true");s.appendChild(dibujo(CHARLA_ICONO));b.appendChild(s);b.appendChild(document.createTextNode("Ver conversación"));b.type="button";b.onclick=()=>abrirCharla(nombre,b,p);return b}
// de dónde sale la conversación de lo que se está pintando: la oficina local, o la máquina del sitio que se pinta ahora
let fuenteCharla=null,maquinaDelDetalle=null;
const fuenteLocal=()=>LIVE?{fuente:"local",token:LIVE.token}:SOURCE==="site"?{fuente:"site",maquina:maquinaDelDetalle}:{fuente:SOURCE};
function pintarFicha(a,box,abiertos){const dl=el("dl");
  ficha(a,abiertos).forEach(r=>{const dd=el("dd");if(r.pct!=null){const b=el("span","pbar"),i=el("i");i.style.width=r.pct+"%";b.appendChild(i);dd.appendChild(b);dd.appendChild(document.createTextNode(" "))}
    if(r.k==="Trabajo"&&!abiertos){dd.className="una-linea";dd.title=r.v}else if(r.title)dd.title=r.title;dd.appendChild(document.createTextNode(r.v));if(r.dif){const x=el("em",r.cls||null," · "+r.dif);dd.appendChild(x)}dl.appendChild(el("dt",null,r.k));dl.appendChild(dd)});box.appendChild(dl);
  if(a.pasos&&a.pasos.length){const d=el("details","pasos");d.open=abiertos;d.appendChild(el("summary",null,"Pasos de la ejecución"+(a.modo?" · "+a.modo:"")));const ol=el("ol","steps");let now=false;
    a.pasos.forEach(p=>{if(p.skipped){const li=el("li");li.appendChild(el("span",null,"—"));const t=el("div");t.appendChild(el("s",null,p.name));t.appendChild(document.createTextNode(" · salteado por el modo"));li.appendChild(t);ol.appendChild(li);return}const cur=!p.done&&!now;if(cur)now=true;const li=el("li",p.done?"done":cur?"now":"");li.appendChild(el("span",null,p.done?"✓":cur?"▸":"·"));li.appendChild(document.createTextNode(p.name+(p.added?" · sumado"+(p.addedPart?" "+p.addedPart:"")+": "+p.added:"")));ol.appendChild(li)});d.appendChild(ol);
    // lo que sumó cada regla, un renglón por regla
    const sumo=new Map();a.pasos.forEach(p=>{if(p.added)sumo.set(p.added,[...(sumo.get(p.added)||[]),p.addedPart||p.name])});
    sumo.forEach((n,regla)=>d.appendChild(el("div",null,"+ "+n.join(", ")+": "+regla)));box.appendChild(d)}
  // la conversación se pide a la oficina abierta en esta máquina, o al sitio; en la foto fija y en la demo no hay de dónde
  const p={...(fuenteCharla||fuenteLocal()),nombre:a.nombre};
  if(a.nombre&&pedidoDeCharla(p))box.appendChild(botonCharla(a.nombre,p))}
// en la tarjeta, la etiqueta suma el número de su tarea del tablero, el mismo de su tarjeta del kanban
function etiquetaComo(como,tarea){const e=el("span","como-chip");e.appendChild(iconoComo(como));e.appendChild(el("span","txt",typeof tarea==="string"&&tarea?como+" · "+tarea:como));return e}
// «8.215 — título» de la historia de una sesión; sin título, el número solo; sin historia, nada
function historiaDe(a){const m=/^Historia (\S+)$/.exec((a&&a.comoTrabaja)||"");if(!m)return "";const t=a.historiaTitulo||a.historia||"";return t?m[1]+" — "+t:m[1]}
// ---------- la conversación: se pide sólo al abrir su ventana, y nunca viaja en la foto ----------
let charlaDe=null,charlaVuelve=null,ultimoPedido=0;
const ALCANCE=SOURCE==="site"?"Llegan de la máquina al sitio, que los guarda sólo en su memoria.":"No se guardan en el disco. Si esta máquina está aprobada en el sitio de la organización, se ven también ahí.";
const ventana=()=>document.getElementById("ventana");
// las cuatro ventanas de la oficina se cierran igual: una X arriba a la derecha, Escape o tocar afuera
// cómo se cierra el panel de cada sala: Escape cierra el primero abierto
const PANELES=new Set();
function botonCerrar(alCerrar){const b=el("button","close","×");b.type="button";b.setAttribute("aria-label","Cerrar");b.onclick=alCerrar;return b}
// Quién hace una tarjeta, si es una sesión de esta oficina. Una fila del tablero puede nombrar a más de una persona: cuenta la primera.
function sesionDeTarjeta(i){const q=String(i.quien||"").trim(),primera=q.split(/[\s,]+/)[0];return agents.find(a=>a.nombre===q)||agents.find(a=>a.nombre===primera)||null;}
// El detalle de una tarjeta del kanban, en la misma ventana que la conversación: su título entero, lo que sabe la tarjeta y, si la hace una sesión, su ficha.
function abrirTarjeta(i,card){const v=ventana(),box=v.firstElementChild,a=sesionDeTarjeta(i),nro=numeroDe(i);charlaDe=null;ultimoPedido+=1;charlaVuelve=card;v.hidden=false;box.classList.add("detalle");box.setAttribute("aria-label","Detalle de la tarjeta");document.documentElement.classList.add("con-ventana");
  const cerrar=botonCerrar(cerrarCharla);box.replaceChildren(...(nro?[el("p","num",nro)]:[]),Object.assign(el("h3",null,i.titulo||"Sin título"),{translate:!i.titulo}));
  const dl=el("dl"),fila=(k,x)=>{if(x==null||x==="")return;const dd=el("dd");dd.append(x);dl.append(el("dt",null,k),dd);};
  fila("Quién",i.quien);if(!a||String(i.hora||"")!==String((finTxt(a)||{}).hora||""))fila("Cuándo",i.hora);if(!a||i.espera!==a.espera)fila("Espera",i.espera);fila("Marca",i.marca);fila("Motivo",i.motivo);fila("Nota",i.nota?Object.assign(el("span",null,i.nota),{translate:false}):i.nota);fila("Grupo",i.grupo);
  // el enlace sólo lleva a estos dos sitios: de los datos sale la ruta, nunca la dirección entera
  if(i.pedido){const texto="Pedido "+i.pedido.numero,base=i.pedido.sitio==="github"?"https://github.com/":i.pedido.sitio==="azure"?"https://dev.azure.com/":null;if(base&&i.pedido.ruta){const l=el("a",null,texto);l.href=base+i.pedido.ruta;l.target="_blank";l.rel="noopener";fila("Pedido",l);}else fila("Pedido",texto);}
  if(dl.children.length)box.append(dl);
  if(a)fichaEnVentana(a,box);
  box.append(cerrar);cerrar.focus();}
function fichaEnVentana(a,box){const s=AST[a.estado]||[a.estado||"","#999"],chips=el("div","chips"),st=el("span","chip","● "+s[0]);st.style.setProperty("--c",s[1]);chips.append(st);if(a.comoTrabaja&&a.comoTrabaja!==s[0])chips.append(etiquetaComo(a.comoTrabaja));box.append(chips);pintarFicha(a,box,true);}
// El detalle de una sesión al tocar su tarjeta, en la misma ventana que la del tablero: igual en la oficina local y en el sitio.
function abrirSesion(a,card){const v=ventana(),box=v.firstElementChild;charlaDe=null;ultimoPedido+=1;charlaVuelve=card;v.hidden=false;box.classList.add("detalle");box.setAttribute("aria-label","Detalle de la sesión");document.documentElement.classList.add("con-ventana");
  const cerrar=botonCerrar(cerrarCharla);box.replaceChildren(el("h3",null,a.nombre||""));fichaEnVentana(a,box);box.append(cerrar);cerrar.focus();}
function abrirCharla(nombre,boton,p=null){const v=ventana(),box=v.firstElementChild;box.classList.remove("detalle");box.setAttribute("aria-label","Conversación");charlaDe=nombre;if(!v.contains(boton))charlaVuelve=boton;v.hidden=false;document.documentElement.classList.add("con-ventana");
  const cerrar=botonCerrar(cerrarCharla);box.replaceChildren(el("h3",null,"Conversación de "+nombre),el("p","m","Leyendo…"),cerrar);cerrar.focus();
  const yo=++ultimoPedido,pedido=p||{...fuenteLocal(),nombre},deSitio=pedido.fuente==="site";
  // lo que falla queda en la consola: en la ventana, la persona ve sólo que no se pudo leer
  fetch(pedidoDeCharla(pedido),{credentials:"same-origin"}).then(r=>{const que=charlaSegunRespuesta(r.status);if(que==="vacia")return {vacia:true,deSitio};if(que!=="datos")throw new Error("respondió "+r.status);return r.json().then(datos=>{if(!charlaConForma(datos))throw new Error("una conversación sin su forma");return {datos}})}).catch(e=>{console.warn("conversación de "+nombre+": "+(e&&e.message));return {falla:true}}).then(c=>{if(yo!==ultimoPedido||charlaDe!==nombre)return;try{pintarCharla(box,nombre,c,cerrar)}catch(e){console.warn("conversación de "+nombre+": "+(e&&e.message));pintarCharla(box,nombre,{falla:true},cerrar)}if(c.datos&&box.querySelector(".conVos"))refrescarCharla(nombre,pedido,yo)});}
// Con la ventana abierta, la conversación se vuelve a leer sola: «Con vos» cambia sólo si llegó algo, y baja al final
// sólo si la persona ya estaba al pie (si subió a leer, no la mueve). Termina al cerrar la ventana o abrir otra.
const REFRESCO_MS=15000;
function refrescarCharla(nombre,pedido,yo){setTimeout(()=>{const sigue=()=>yo===ultimoPedido&&charlaDe===nombre&&vosDe&&vosDe.nombre===nombre;if(!sigue())return;
  fetch(pedidoDeCharla(pedido),{credentials:"same-origin"}).then(r=>r.ok?r.json():null).then(d=>{if(!d||!sigue()||!charlaConForma(d))return;
    const firma=JSON.stringify(d.conVos||[]);if(firma===vosDe.firma)return;vosDe.firma=firma;
    const ch=vosDe.vos.querySelector(".chat"),alPie=!ch||ch.scrollHeight-ch.scrollTop-ch.clientHeight<40;
    vosDe.vos.replaceChildren(conVosLista(nombre,d.conVos));const n=vosDe.vos.querySelector(".chat");if(n&&alPie)n.scrollTop=n.scrollHeight})
    .catch(()=>{}).then(()=>refrescarCharla(nombre,pedido,yo))},REFRESCO_MS)}
function cerrarCharla(){const v=ventana();if(v.hidden)return;v.hidden=true;document.documentElement.classList.remove("con-ventana");v.firstElementChild.classList.remove("detalle");v.firstElementChild.replaceChildren();charlaDe=null;ultimoPedido+=1;if(charlaVuelve&&charlaVuelve.isConnected)charlaVuelve.focus({preventScroll:true});charlaVuelve=null;}
// Escape cierra sólo la de arriba: la ventana, si está abierta; si no, el panel de la sala
document.addEventListener("keydown",e=>{if(e.key!=="Escape")return;if(!ventana().hidden){cerrarCharla();return}for(const c of PANELES)if(c())return;});
// El formato simple de un mensaje: negritas, código y listas. Todo se arma con nodos y textContent, así que lo que traiga
// el mensaje nunca llega a ser HTML.
function enLinea(padre,texto){for(const p of String(texto).split(/(\*\*[^*\n]+\*\*|`[^`\n]+`)/)){if(!p)continue;
  if(p.startsWith("**")&&p.endsWith("**")&&p.length>4){const e=document.createElement("strong");e.textContent=p.slice(2,-2);padre.append(e)}
  else if(p.startsWith("`")&&p.endsWith("`")&&p.length>2){const e=document.createElement("code");e.textContent=p.slice(1,-1);padre.append(e)}
  else padre.append(document.createTextNode(p))}}
// una tabla de markdown, como grilla: los renglones seguidos que empiezan con `|`; el de guiones separa el encabezado
const celdasDe=l=>l.trim().replace(/^\|/,"").replace(/\|\s*$/,"").split("|").map(c=>c.trim());
function formatear(texto){const out=[];let lista=null,codigo=null,tabla=null;
  for(const linea of String(texto).split("\n")){
    if(/^\s*```/.test(linea)){if(codigo){codigo=null}else{const pre=document.createElement("pre");codigo=document.createElement("code");pre.append(codigo);out.push(pre);lista=null;tabla=null}continue}
    if(codigo){codigo.textContent+=(codigo.textContent?"\n":"")+linea;continue}
    if(/^\s*\|.*\|\s*$/.test(linea)){lista=null;
      if(/^\s*\|[\s:|-]+\|\s*$/.test(linea)&&/-/.test(linea)){if(tabla&&tabla.cuerpo===null){const tb=document.createElement("tbody");tabla.t.append(tb);tabla.cuerpo=tb}continue}
      if(!tabla){const caja=document.createElement("div");caja.className="grilla";const t=document.createElement("table");caja.append(t);out.push(caja);const th=document.createElement("thead");t.append(th);tabla={t,cabeza:th,cuerpo:null}}
      const tr=document.createElement("tr");for(const c of celdasDe(linea)){const td=document.createElement(tabla.cuerpo?"td":"th");enLinea(td,c);tr.append(td)}
      (tabla.cuerpo||tabla.cabeza).append(tr);continue}
    tabla=null;
    const it=/^\s*(?:([-*•])|(\d+)[.)])\s+(.*)$/.exec(linea);
    if(it){const tipo=it[2]?"OL":"UL";if(!lista||lista.tagName!==tipo){lista=document.createElement(tipo);out.push(lista)}const li=document.createElement("li");enLinea(li,it[3]);lista.append(li);continue}
    lista=null;const limpia=linea.replace(/^\s*#{1,6}\s+/,"");if(!limpia.trim())continue;
    const p=document.createElement("p");if(limpia!==linea){const f=document.createElement("strong");f.textContent=limpia.replace(/\*\*/g,"");p.append(f)}else enLinea(p,linea);out.push(p)}
  return out}
function msg(quien,cuando,texto,mio){const box=document.createElement("div");box.className="msg"+(mio?" mio":"");const b=document.createElement("b"),t=Number(cuando),hh=Number.isFinite(t)&&t>0?new Date(t):null;b.textContent=quien+(hh?" · "+String(hh.getHours()).padStart(2,"0")+":"+String(hh.getMinutes()).padStart(2,"0"):"");const cuerpo=formatear(texto);cuerpo.forEach(n=>n.setAttribute&&n.setAttribute("translate","no"));box.append(b,...cuerpo);return box}
// Abre como un chat: cada conversación en lo último, dentro de su caja.
function listaCharla(filas,vacio){if(!filas.length)return el("p","m",vacio);const ch=el("div","chat");filas.forEach(f=>ch.append(f));return ch}
// Las dos conversaciones de la coordinadora, de a una y con todo el alto: abre en la primera. La otra arranca en lo último al mostrarse.
function pestanasCharla(partes){const tabs=el("div","seg pestanas"),paneles=[];tabs.setAttribute("role","radiogroup");tabs.setAttribute("aria-label","Con quién");
  partes.forEach(([titulo,lista],i)=>{const l=document.createElement("label"),r=document.createElement("input"),p=el("div","pestana");r.type="radio";r.name="charlaCon";r.checked=i===0;p.hidden=i>0;p.append(lista);paneles.push(p);
    r.onchange=()=>{paneles.forEach((x,j)=>{x.hidden=j!==i});const ch=lista.classList.contains("chat")?lista:lista.querySelector(".chat");if(ch&&!ch.dataset.vista){ch.dataset.vista="1";ch.scrollTop=ch.scrollHeight;}};l.append(r,el("span",null,titulo));tabs.append(l);});
  return [tabs,...paneles]}
// Cuándo fue el último mensaje con una sesión: la hora sola si es de hoy; si no, con el día, como las demás horas de la oficina.
function horaDeSesion(ms){const t=Number(ms);if(!Number.isFinite(t)||t<=0)return "";const d=new Date(t),h=String(d.getHours()).padStart(2,"0")+":"+String(d.getMinutes()).padStart(2,"0");if(d.toDateString()===new Date().toDateString())return h;
  // otro día: con la fecha, porque el día de la semana solo mezcla semanas distintas («vie 01:41» de hace dos viernes)
  return DAYS[d.getDay()]+" "+String(d.getDate()).padStart(2,"0")+"/"+String(d.getMonth()+1).padStart(2,"0")+" "+h;}
// La conversación con cada sesión, de a una: una fila de botones, la que habló último primero, y sus mensajes abajo. Ya está toda leída: elegir otra no vuelve a leer.
const SESIONES_A_LA_VISTA=8;
function charlaPorSesion(nombre,sesiones,vacio){if(!sesiones.length)return listaCharla([],vacio);
  const box=el("div","porSesion"),fila=el("div","quienes");fila.setAttribute("role","group");fila.setAttribute("aria-label","Con qué sesión");
  let actual=null;
  // una cerrada dice su última actividad, que es lo que se sabe: la hora en que se cerró no está escrita
  const boton=s=>{const b=el("button",s.cerrada?"cerrada":null,s.sesion);b.type="button";b.setAttribute("aria-pressed","false");b.append(el("small",null,s.cerrada?(horaDeSesion(s.ultimaActividad)?"última actividad "+horaDeSesion(s.ultimaActividad):"cerrada, sin hora"):horaDeSesion(s.at)));b.onclick=()=>elegir(s,b);return b;},
    elegir=(s,b)=>{if(actual)actual.setAttribute("aria-pressed","false");b.setAttribute("aria-pressed","true");actual=b;const ch=listaCharla(s.mensajes.map(m=>msg(m.de,m.at,m.texto,m.de===nombre)),vacio);box.replaceChildren(fila,...(s.cerrada?[el("p","m","Esta sesión está cerrada: no recibe mensajes.")]:[]),ch);ch.scrollTop=ch.scrollHeight;};
  // primero las vivas; después una línea «Cerradas» y las cerradas, en gris
  const vivas=sesiones.filter(s=>!s.cerrada),cerradas=sesiones.filter(s=>s.cerrada);
  const botones=vivas.slice(0,SESIONES_A_LA_VISTA).map(boton);fila.append(...botones);
  const resto=vivas.slice(SESIONES_A_LA_VISTA);
  if(resto.length){const mas=el("button","mas","Las otras "+resto.length);mas.type="button";mas.onclick=()=>{const nuevos=resto.map(boton);mas.replaceWith(...nuevos);nuevos[0].focus();};fila.append(mas);}
  const deCerradas=cerradas.map(boton);if(cerradas.length)fila.append(el("p","cerradas","Cerradas"),...deCerradas);
  elegir(sesiones.find(s=>!s.cerrada)||cerradas[0],botones[0]||deCerradas[0]);return box;}
// «Con vos», en toda sesión: lo que le escribiste (en su pestaña o desde la oficina) y lo que contestó.
const VOS_VACIO="No hay mensajes con vos en lo último de su conversación.";
// un turno que no arrancó la persona (un mensaje de otra sesión, una tarea de fondo que terminó) va con su origen y otro color
const conVosLista=(nombre,lista)=>listaCharla((lista||[]).map(m=>{
  if(m.sinPersona){const b=msg(nombre+" · "+(m.origen||"sin un mensaje tuyo"),m.at,m.texto,false);b.classList.add("sola");return b}
  return msg(m.quien==="vos"?(m.oficina?"Vos · desde la oficina":"Vos"):nombre,m.at,m.texto,m.quien==="vos")}),VOS_VACIO);
// la lista «Con vos» de la ventana abierta: al llegar la respuesta se cambia sólo ella, sin tocar lo que está escrito en el campo
let vosDe=null;
function pintarCharla(box,nombre,c,cerrar){const fin=x=>{box.insertBefore(x,cerrar)};
  const leyendo=box.querySelector("p.m");if(leyendo)leyendo.remove();
  // en el sitio, un 404 es que todavía no llegó; en la oficina local, que la sesión ya no está
  if(c.vacia){fin(el("p","m",c.deSitio?"La conversación de esta sesión todavía no llegó al sitio.":"Esta sesión ya no está en la oficina."));return}
  if(c.falla){fin(el("p","m","No se pudo leer la conversación de esta sesión."));return}
  const d=c.datos||{},vos=el("div","conVos");vos.append(conVosLista(nombre,d.conVos));vosDe={nombre,vos,firma:JSON.stringify(d.conVos||[])};
  const alFinal=()=>box.querySelectorAll(".chat").forEach(ch=>{ch.scrollTop=ch.scrollHeight});
  if(d.sinConversacion){fin(el("p","m","La conversación de esta sesión no se lee desde la oficina."));}
  else if(d.sinCoordinadora){fin(el("h4",null,"Con vos"));fin(vos);fin(el("p","m","Esta máquina no tiene coordinadora designada: no hay con quién cruzar los mensajes. "+ALCANCE));}
  else if(d.conSesiones){pestanasCharla([["Con vos",vos],
      ["Con las sesiones",charlaPorSesion(nombre,d.conSesiones||[],"No hay mensajes con las sesiones en lo último de su conversación.")]]).forEach(fin);
    fin(el("p","m","Todos los turnos que se leen de su conversación (los que no arrancaste vos, en otro color), y los últimos 10 mensajes con cada sesión, en orden; primero la que habló último. "+ALCANCE+" Las contraseñas y las claves se tapan."));}
  else{const filas=(d.conCoordinadora||[]).map(m=>msg(m.propio?nombre:m.de,m.at,m.texto,m.propio));if(d.arranque)filas.unshift(msg("Mensaje de arranque",d.arranque.at,d.arranque.texto,false));
    pestanasCharla([["Con vos",vos],["Con la coordinadora",listaCharla(filas,"No hay mensajes con la coordinadora en lo último de su conversación.")]]).forEach(fin);
    fin(el("p","m","Todos los turnos que se leen de su conversación (los que no arrancaste vos, en otro color), y los últimos 10 mensajes con la coordinadora. "+ALCANCE+" Las contraseñas y las claves se tapan."));}
  if(LIVE&&d.oficina)campoMandar(nombre,d.oficina,fin);
  alFinal()}
// ── Escribirle a la sesión, sólo con la oficina viva. Le llega como un mensaje de la persona y nunca firma ni aprueba nada:
// la ventana no tiene ningún botón que apruebe o conteste un cuadro. El proceso dice en qué va cada mensaje por el WebSocket.
const MANDAR_FIJO="Esto le llega como un mensaje tuyo. No firma ni aprueba nada.";
const CUADRO_TXT="Está esperando que contestes su cuadro: lo va a leer cuando lo hagas.";
const ESTADO_TXT={mandado:"Mandado.",recibido:"Lo recibió."};
const TOPE_MENSAJE=4000;
// los mensajes de esta página que todavía no terminaron: id → { nombre, texto, campo, estado }
const enCurso=new Map();
function campoMandar(nombre,ofi,fin,extra,descartar){const sec=el("div","mandar");sec.setAttribute("role","group");sec.setAttribute("aria-label","Escribirle a "+nombre);
  if(ofi.recibe!=="si"&&ofi.recibe!=="espera-cierre"){sec.append(el("p","m noRecibe",ofi.motivo||"Esta sesión no puede recibir mensajes de la oficina."));fin(sec);return}
  const campo=document.createElement("textarea"),boton=el("button","verCharla","Mandar"),estado=el("p","m estadoMensaje");
  campo.rows=3;campo.setAttribute("aria-label","Mensaje para "+nombre+" (Enter manda; Mayúscula y Enter, otro renglón)");boton.type="button";estado.setAttribute("role","status");
  campo.placeholder="Enter manda · Mayúscula+Enter, otro renglón";
  estado.textContent=ofi.cuadro?CUADRO_TXT:ofi.recibe==="espera-cierre"?"Lo va a recibir cuando termine lo que está haciendo.":"";
  const mandar=igual=>{const texto=campo.value;
    if(!texto.trim()){estado.textContent="El mensaje está vacío.";return}
    if(Array.from(texto).length>TOPE_MENSAJE){estado.textContent="El mensaje pasa de "+TOPE_MENSAJE+" caracteres.";return}
    boton.disabled=true;
    fetch("mensaje?t="+encodeURIComponent(LIVE.token),{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({s:nombre,texto,igual:Boolean(igual),...(extra||{})})})
      .then(r=>r.json().catch(()=>({})).then(j=>({ok:r.ok,j})))
      .then(({ok,j})=>{boton.disabled=false;
        if(ok&&j.id){campo.value="";enCurso.set(j.id,{nombre,texto,campo,estado});estado.textContent=j.motivo||(j.cuadro?CUADRO_TXT:ESTADO_TXT.mandado);if(window.tablero.avion)window.tablero.avion(nombre);
          const antes=tempranos.get(j.id);if(antes){tempranos.delete(j.id);alMensaje(antes)}return}
        if(j.parece==="aprobacion"){const igualB=el("button","mas","Mandar igual");igualB.type="button";igualB.onclick=()=>mandar(true);estado.replaceChildren(document.createTextNode(j.motivo+" "),igualB);return}
        if(j.cerrada&&descartar){const b=el("button","mas","Descartar");b.type="button";b.onclick=descartar;estado.replaceChildren(document.createTextNode(j.motivo+" "),b);return}
        estado.textContent=j.motivo||"No se pudo mandar."})
      .catch(()=>{boton.disabled=false;estado.textContent="No se pudo mandar."})};
  boton.onclick=()=>mandar(false);
  // Enter manda, como en un chat; con Mayúscula (o mientras se compone un acento) es otro renglón
  campo.onkeydown=e=>{if(e.key==="Enter"&&!e.shiftKey&&!e.isComposing&&!boton.disabled){e.preventDefault();mandar(false)}};
  sec.append(el("p","m mandarFijo",MANDAR_FIJO),campo,boton,estado);fin(sec)}
// lo que dice el proceso de un mensaje: recibido, no entregado (vuelve el texto al campo) o entregado y sin aparecer
// un aviso puede llegar antes que la respuesta de «Mandar» (la sesión lo toma enseguida): se guarda y se aplica al conocer el mensaje
const tempranos=new Map();
function alMensaje(m){const p=enCurso.get(m.id);if(!p){if(tempranos.size<20)tempranos.set(m.id,m);return}
  if(m.estado==="recibido"){p.estado.textContent=ESTADO_TXT.recibido;esperarRespuesta(p.nombre,m.id);return}
  enCurso.delete(m.id);
  if(m.estado==="no-entregado"){p.estado.textContent=m.motivo||"No le llegó.";if(!p.campo.value)p.campo.value=p.texto;return}
  if(m.motivo)p.estado.textContent=m.motivo}
// la respuesta aparece en «Con vos» de la misma ventana: se vuelve a leer la conversación hasta que el mensaje tenga la suya
const SIN_RESPUESTA="Todavía no contestó: mirá su conversación más tarde.";
// pasados unos 10 minutos deja de mirar, y lo dice en la línea de estado del mensaje
function esperarRespuesta(nombre,id,veces=0){if(veces>120){const c=enCurso.get(id);if(c&&c.estado&&c.estado.isConnected)c.estado.textContent=SIN_RESPUESTA}
  if(veces>120||!vosDe||vosDe.nombre!==nombre||charlaDe!==nombre){enCurso.delete(id);return}
  fetch(pedidoDeCharla({fuente:"local",token:LIVE.token,nombre})).then(r=>r.ok?r.json():null).then(d=>{
    if(!d||!vosDe||vosDe.nombre!==nombre)return;const lista=d.conVos||[],i=lista.findIndex(x=>x.oficina&&x.id===id);
    if(i>=0){vosDe.vos.replaceChildren(conVosLista(nombre,lista));const ch=vosDe.vos.querySelector(".chat");if(ch)ch.scrollTop=ch.scrollHeight}
    if(i>=0&&lista.slice(i+1).some(x=>x.quien!=="vos")){enCurso.delete(id);return}
    setTimeout(()=>esperarRespuesta(nombre,id,veces+1),5000)}).catch(()=>setTimeout(()=>esperarRespuesta(nombre,id,veces+1),5000))}
// sin 3D, la tabla queda abierta y la sala dice por qué
function sinTresD(msg){const o=document.getElementById("ovl");o.textContent=msg;o.hidden=false;const t=document.getElementById("tablewrap");t.hidden=false;t.open=true}
window.tablero={agents:()=>agents,items:()=>items,kanban:()=>DATA.kanban||null,meta:()=>meta,site:()=>SITE,sobres:()=>DATA.sobres||[],live:()=>LIVE,AST,SHIRT,fmt,finTxt,sinTresD,pintarFicha,iconoComo,etiquetaComo,dibujo,AVION_ICONO};
// el reloj de la página (decisión 20): cada minuto compara la hora con la última novedad de cada sesión y marca las
// calladas; sin pid, pasadas las 2 h, la da por inactiva. No consulta nada afuera: mira la hora y los datos que tiene.
const QUIET_DEFAULT=15,DEAD_MS=2*3600000;
function umbral(m){const n=Number(m&&m.quietMin);return Number.isFinite(n)&&n>0?n:QUIET_DEFAULT}
function relojTick(list,now,m){const q=umbral(m)*60000,hh=t=>{const d=new Date(t);return String(d.getHours()).padStart(2,"0")+":"+String(d.getMinutes()).padStart(2,"0")};
  (list||[]).forEach(a=>{if(typeof a.novedadMs!=="number"||a.estado==="inactiva")return;const desde="sin novedades desde las "+hh(a.novedadMs);
    if(a.sinPid&&now-a.novedadMs>DEAD_MS){a.estado="inactiva";a.callada=null;a.haciendo="Inactiva: "+desde+".";return}
    a.callada=a.estado!=="parada"&&now-a.novedadMs>q?desde:null})}
// fin del reloj
// el reloj corre también al abrir y con cada foto nueva: la foto y el minuto siguiente dicen lo mismo de cada sesión
if(!CON_OFICINAS){relojTick(agents,Date.now(),meta);renderTop();renderCrew();
  setInterval(()=>{relojTick(agents,Date.now(),meta);renderCrew();if(window.tablero.refresh)window.tablero.refresh()},60000);}
// la oficina viva: cada foto nueva actualiza en el lugar; si el proceso se cierra, queda la última foto y el aviso
const CERRADA="La oficina se cerró. Corré /office otra vez para verla al día.";
function cerrada(){const o=document.getElementById("ovl");o.textContent=CERRADA;o.hidden=false;const fl=document.getElementById("freeLine");fl.textContent=CERRADA;fl.hidden=false}
if(LIVE){const ws=new WebSocket("ws://"+location.host+"/live?t="+encodeURIComponent(LIVE.token));
  ws.onmessage=ev=>{const o=document.getElementById("ovl"),FALLA="No pude dibujar la última novedad; la oficina muestra la anterior. Corré /office otra vez si sigue así.";try{const m=JSON.parse(ev.data);if(m&&m.type==="mensaje"){alMensaje(m);return}if(!m||m.type!=="foto")return;setData(m.data);relojTick(agents,Date.now(),meta);renderTop();renderCrew();if(traducir(o.textContent)===traducir(FALLA)){o.textContent="";o.hidden=true}if(window.tablero.refresh)window.tablero.refresh()}catch(e){console.error(e);o.textContent=FALLA;o.hidden=false}};
  ws.onclose=cerrada;}
if(!CON_OFICINAS)setTimeout(()=>{if(!window.tablero.started)sinTresD("Este navegador no pudo cargar la oficina en 3D; las tarjetas y la tabla tienen lo mismo.")},8000);
// sólo cierra un toque que empieza y termina afuera: seleccionar texto adentro y soltar afuera no la cierra
{const v=document.getElementById("ventana");let empezoAfuera=false;v.addEventListener("pointerdown",e=>{empezoAfuera=e.target===e.currentTarget;});v.addEventListener("click",e=>{if(e.target===e.currentTarget&&empezoAfuera)cerrarCharla();empezoAfuera=false;});}
// la sala en 3D: una por oficina, cada una con su lugar en la página y sus datos
let LIB_3D=null;
const cargarTresD=()=>LIB_3D??=Promise.all([import("three"),import("three/addons/controls/OrbitControls.js"),import("three/addons/geometries/RoundedBoxGeometry.js"),import("three/addons/postprocessing/EffectComposer.js"),import("three/addons/postprocessing/RenderPass.js"),import("three/addons/postprocessing/UnrealBloomPass.js"),import("three/addons/postprocessing/OutputPass.js")]);
function armarSala(stage,T){cargarTresD().then(([THREE,{OrbitControls},{RoundedBoxGeometry},{EffectComposer},{RenderPass},{UnrealBloomPass},{OutputPass}])=>{
if(T.cancelada)return;
const labelsEl=stage.querySelector(".labels"),panel=stage.querySelector(".panel3"),ovl=stage.querySelector(".ovl");
T.started=true;
function aviso(t){ovl.textContent=t;ovl.hidden=!t}
try{construir()()}catch(e){console.error(e);T.sinTresD("Este navegador no puede mostrar la oficina en 3D; las tarjetas y la tabla tienen lo mismo.")}

function construir(){
// ---------- motor ----------
const renderer=new THREE.WebGLRenderer({antialias:true,alpha:true});
// la oficina queda abierta horas: la resolución tiene tope, y las sombras no se recalculan en cada cuadro
renderer.setPixelRatio(Math.min(devicePixelRatio,1.25));
renderer.shadowMap.enabled=true;renderer.shadowMap.type=THREE.PCFSoftShadowMap;renderer.shadowMap.autoUpdate=false;renderer.shadowMap.needsUpdate=true;
renderer.toneMapping=THREE.ACESFilmicToneMapping;renderer.toneMappingExposure=1.12;renderer.outputColorSpace=THREE.SRGBColorSpace;
stage.prepend(renderer.domElement);
const scene=new THREE.Scene();
const cam=new THREE.OrthographicCamera(-8,8,6,-6,0.1,200);
const TARGET=new THREE.Vector3(5,1.1,5);
cam.position.copy(TARGET).add(new THREE.Vector3(1,0.86,1).multiplyScalar(30));cam.lookAt(TARGET);
const controls=new OrbitControls(cam,renderer.domElement);
controls.target.copy(TARGET);controls.enablePan=false;controls.enableDamping=true;
controls.minAzimuthAngle=Math.PI/4-.45;controls.maxAzimuthAngle=Math.PI/4+.45;
controls.minPolarAngle=.75;controls.maxPolarAngle=1.05;controls.minZoom=.8;controls.maxZoom=2.6;controls.update();

// ---------- utilidades ----------
const geoCache={};
const RB=(w,h,d,r=.05,s=3)=>geoCache[[w,h,d,r,s].join()]??=new RoundedBoxGeometry(w,h,d,s,r);
const M=(color,o={})=>new THREE.MeshStandardMaterial({color,roughness:o.r??.75,metalness:o.m??0,...(o.x||{})});
function add(geo,mat,x,y,z,parent=scene,shadow=true){const m=new THREE.Mesh(geo,mat);m.position.set(x,y,z);m.castShadow=shadow;m.receiveShadow=true;parent.add(m);return m}
function canvasTex(w,h,draw,rep){const c=document.createElement("canvas");c.width=w;c.height=h;const g=c.getContext("2d");draw(g,w,h);const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace;t.anisotropy=4;if(rep){t.wrapS=t.wrapT=THREE.RepeatWrapping;t.repeat.set(...rep)}t.userData={c,g};return t}
let seed=7;const srnd=()=>(seed=(seed*16807)%2147483647)/2147483647;
const FONT="system-ui,-apple-system,'Segoe UI',sans-serif";

// ---------- texturas ----------
const texFloor=canvasTex(512,512,(g,w,h)=>{const rows=8;for(let r=0;r<rows;r++){let x=-srnd()*120;while(x<w){const len=140+srnd()*120,l=52+srnd()*10;g.fillStyle=`hsl(${24+srnd()*6},${48+srnd()*10}%,${l}%)`;g.fillRect(x,r*h/rows,len,h/rows);
  g.strokeStyle="rgba(80,40,20,.12)";for(let k=0;k<5;k++){g.beginPath();const yy=r*h/rows+srnd()*h/rows;g.moveTo(x,yy);g.bezierCurveTo(x+len*.3,yy+4,x+len*.6,yy-4,x+len,yy);g.stroke()}
  g.fillStyle="rgba(60,30,15,.55)";g.fillRect(x,r*h/rows,2,h/rows);x+=len}g.fillStyle="rgba(60,30,15,.5)";g.fillRect(0,r*h/rows,w,2)}},[2.5,2.5]);
const texBrick=canvasTex(512,512,(g,w,h)=>{g.fillStyle="#5a3530";g.fillRect(0,0,w,h);const bh=32,bw=88;for(let r=0;r<h/bh;r++)for(let x=-(r%2)*bw/2;x<w;x+=bw){g.fillStyle=`hsl(${8+srnd()*10},${38+srnd()*14}%,${32+srnd()*10}%)`;g.fillRect(x+3,r*bh+3,bw-6,bh-6);g.fillStyle="rgba(255,255,255,.05)";g.fillRect(x+3,r*bh+3,bw-6,4)}},[3,1.2]);
const texPlaster=canvasTex(256,256,(g,w,h)=>{g.fillStyle="#7a5873";g.fillRect(0,0,w,h);for(let i=0;i<2200;i++){g.fillStyle=`rgba(${srnd()>.5?255:0},${srnd()>.5?220:0},255,.035)`;g.fillRect(srnd()*w,srnd()*h,2,2)}},[3,1]);
const texWains=canvasTex(512,128,(g,w,h)=>{g.fillStyle="#7a4a2c";g.fillRect(0,0,w,h);for(let x=0;x<w;x+=64){g.fillStyle="rgba(0,0,0,.25)";g.fillRect(x,0,3,h);g.fillStyle="rgba(255,220,180,.08)";g.fillRect(x+3,0,2,h)}g.fillStyle="#5a321c";g.fillRect(0,0,w,10)},[4,1]);
const texRug=canvasTex(512,440,(g,w,h)=>{g.fillStyle="#5a3a63";g.fillRect(0,0,w,h);g.strokeStyle="#d9b98a";g.lineWidth=10;g.strokeRect(18,18,w-36,h-36);g.fillStyle="#8a3d4f";g.fillRect(34,34,w-68,h-68);g.strokeStyle="#c98b5a";g.lineWidth=4;g.strokeRect(48,48,w-96,h-96);
  for(let x=60;x<w-60;x+=26){g.fillStyle="#d9b98a";g.beginPath();g.arc(x,40,5,0,7);g.arc(x,h-40,5,0,7);g.fill();}
  g.save();g.translate(w/2,h/2);for(let k=0;k<4;k++){g.rotate(Math.PI/2);g.fillStyle="#6b4a7a";g.beginPath();g.ellipse(0,-70,38,70,0,0,7);g.fill();}g.fillStyle="#d9b98a";g.beginPath();g.arc(0,0,46,0,7);g.fill();g.fillStyle="#5a3a63";g.beginPath();g.arc(0,0,30,0,7);g.fill();g.restore();
  for(let i=0;i<3000;i++){g.fillStyle=`rgba(0,0,0,${srnd()*.08})`;g.fillRect(srnd()*w,srnd()*h,2,2);}});
const texCity=canvasTex(512,300,(g,w,h)=>{const s=g.createLinearGradient(0,0,0,h);s.addColorStop(0,"#5b3c8f");s.addColorStop(.45,"#e0708a");s.addColorStop(.8,"#ffb36b");g.fillStyle=s;g.fillRect(0,0,w,h);
  g.fillStyle="#ffd28a";g.beginPath();g.arc(w*.62,h*.72,34,0,7);g.fill();
  let x=0;while(x<w){const bw=30+srnd()*50,bh=70+srnd()*150;g.fillStyle=`hsl(${265+srnd()*15},30%,${16+srnd()*8}%)`;g.fillRect(x,h-bh,bw,bh);for(let yy=h-bh+8;yy<h-6;yy+=12)for(let xx=x+5;xx<x+bw-6;xx+=9)if(srnd()>.55){g.fillStyle=srnd()>.3?"#ffcf6e":"#ff9f5a";g.fillRect(xx,yy,4,6)}x+=bw+2}});
const texCork=canvasTex(256,160,(g,w,h)=>{g.fillStyle="#b0804e";g.fillRect(0,0,w,h);for(let i=0;i<900;i++){g.fillStyle=`rgba(70,40,20,${srnd()*.4})`;g.fillRect(srnd()*w,srnd()*h,2,2)}const cs=["#ffe066","#ff9ec7","#8fe3b0","#9cc7ff"];for(let i=0;i<6;i++){g.save();g.translate(30+i%3*75,35+Math.floor(i/3)*70);g.rotate((srnd()-.5)*.3);g.fillStyle=cs[i%4];g.fillRect(-24,-22,48,44);g.fillStyle="rgba(0,0,0,.25)";for(let l=0;l<3;l++)g.fillRect(-16,-10+l*9,32,2);g.fillStyle="#d33";g.beginPath();g.arc(0,-18,3,0,7);g.fill();g.restore()}});
// el cartel: el nombre de la organización, grande; «Agentes de IA», chico
const texSign=canvasTex(1024,300,()=>{});
function drawSign(){const {g}=texSign.userData,w=1024,h=300;g.clearRect(0,0,w,h);g.fillStyle="#1d1030";g.beginPath();g.roundRect(6,6,w-12,h-12,36);g.fill();g.strokeStyle="#b67bff";g.lineWidth=8;g.shadowColor="#c58cff";g.shadowBlur=30;g.stroke();g.shadowBlur=0;
  g.save();g.translate(150,155);g.strokeStyle="#c9a2ff";g.lineWidth=10;g.beginPath();g.roundRect(-70,-50,140,110,26);g.stroke();g.beginPath();g.moveTo(0,-50);g.lineTo(0,-85);g.stroke();g.beginPath();g.arc(0,-92,9,0,7);g.stroke();g.fillStyle="#e9d6ff";g.beginPath();g.arc(-30,0,13,0,7);g.arc(30,0,13,0,7);g.fill();g.fillRect(-28,30,56,8);g.restore();
  g.shadowColor="#c58cff";g.shadowBlur=24;g.fillStyle="#f1e4ff";g.font="700 140px "+FONT;g.fillText("TYCON",290,165);g.shadowBlur=0;g.font="600 52px "+FONT;g.fillStyle="#c79cff";g.fillText("Agentes de IA",296,240);texSign.needsUpdate=true;}
drawSign();
// el panel de la pared: lo pendiente de esta máquina
const texPanel=canvasTex(768,640,()=>{});
// las columnas del kanban, con sus colores; lo que quedó a medio camino se cuenta aparte
const KCOL={firma:"#ffb04d",curso:"#6cb6ff",entrando:"#c4bdf0",sinEmpezar:"#9aa3a0",hechos:"#3ddc84"},HALF="#ff6b80";
const stampOf=(k,meta)=>k&&k.escrito||"Al día a las "+meta.actualizado;
// El orden del panel de la pared y de su detalle: primero lo que se está trabajando.
// `n`: el número de cada cuadro, el mismo del kanban (una tarjeta con varias firmas cuenta cada una)
function paredEnOrden(K){const cols=(K&&K.columnas)||[],cuenta=l=>l.reduce((s,t)=>s+(Number.isInteger(t.cuenta)&&t.cuenta>0?t.cuenta:1),0);return ["firma","curso","entrando","medio","sinEmpezar","hechos"].map(id=>{if(id==="medio"){const t=(K&&K.medioCamino)||[];return {id,nombre:"A medio camino",tarjetas:t,n:t.length,color:HALF};}const c=cols.find(x=>x.id===id);if(!c)return null;const t=(c.tarjetas||[]).filter(x=>id!=="sinEmpezar"||x.local!==true);return {id,nombre:c.nombre,tarjetas:t,n:cuenta(t),color:KCOL[id]||"#9aa3a0"};}).filter(Boolean);}
function drawPanel(){const {g}=texPanel.userData,w=768,h=640,k=T.kanban(),meta=T.meta();g.clearRect(0,0,w,h);g.fillStyle="#0e1220";g.beginPath();g.roundRect(4,4,w-8,h-8,26);g.fill();g.strokeStyle="#4a5a8a";g.lineWidth=8;g.stroke();
  g.fillStyle="#ffffff";g.font="800 64px "+FONT;g.fillText("Pendientes",36,76);
  // arriba, lo que te necesita (firmas, cuadros y esperas), el mismo número que su página, y cuántas de esas son firmas;
  // en el sitio esa página no está, y queda lo que te toca
  const toca=(meta&&meta.teToca)||[],nec=meta&&meta.teNecesita;g.fillStyle="#ffb04d";g.textAlign="right";
  if(Array.isArray(nec)){const f=nec.filter(x=>x.clase==="firma").length;g.font="800 40px "+FONT;g.fillText("Te necesita: "+nec.length,w-36,60);g.font="700 24px "+FONT;g.fillText(f===1?"de esas, 1 es firma":"de esas, "+f+" son firmas",w-36,88);}
  else{g.font="800 46px "+FONT;g.fillText("Te toca: "+toca.length,w-36,72);}g.textAlign="left";
  const stats=paredEnOrden(k).map(c=>[c.nombre,c.n,c.color]);
  stats.forEach(([l,n,c],i)=>{const x=36+(i%2)*356,y=96+Math.floor(i/2)*156;g.fillStyle="#1b2236";g.beginPath();g.roundRect(x,y,340,128,18);g.fill();g.fillStyle=c;g.fillRect(x,y,12,128);
    g.font="800 84px "+FONT;g.fillText(String(n),x+30,y+82);g.fillStyle="#ffffff";g.font="700 32px "+FONT;g.fillText(l,x+30,y+116);});
  // debajo de los cuadros, las historias abiertas en main y de cuándo es el dato (los otros proyectos van sólo al detalle)
  // la línea que no entra en el ancho (el motivo de «Sin proyecto principal») va en dos renglones, cortada por palabras
  const A=k&&k.abiertas;if(A&&A.linea){g.fillStyle="#ffffff";g.font="700 23px "+FONT;const ancho=t=>{const m=g.measureText&&g.measureText(t);return (m&&m.width)||0},cabe=w-72,pal=A.linea.split(" ");let uno=A.linea,dos="";
    if(ancho(A.linea)>cabe){uno="";for(let i=0;i<pal.length;i++){const p=uno?uno+" "+pal[i]:pal[i];if(uno&&ancho(p)>cabe){dos=pal.slice(i).join(" ");break;}uno=p;}}
    g.fillText(uno,36,dos?552:562);if(dos)g.fillText(dos,36,580);if(A.hora){g.fillStyle="#9fb0d8";g.font="600 20px "+FONT;g.fillText(A.hora,36,dos?604:588);}}
  g.fillStyle="#dfe6ff";g.font="600 26px "+FONT;g.textAlign="right";g.fillText("tocá para ver el detalle",w-36,622);g.textAlign="left";
  if(meta&&meta.actualizado){g.fillStyle="#9fb0d8";g.font="600 26px "+FONT;g.fillText(stampOf(k,meta),36,622);}texPanel.needsUpdate=true;}

// ---------- habitación ----------
const S=10,WH=4.2;
add(RB(S+1.0,.7,S+1.0,.28,4),M("#e8cdb6",{r:.6}),S/2-.2,-.36,S/2-.2);
add(RB(S+.7,.4,S+.7,.16,4),M("#8a5a3c",{r:.6}),S/2-.2,-.215,S/2-.2);
const floor=add(new THREE.PlaneGeometry(S,S),M("#ffffff",{r:.55,x:{map:texFloor}}),S/2,.001,S/2,scene,false);floor.rotation.x=-Math.PI/2;
add(new THREE.BoxGeometry(.35,WH,S+.35),M("#3b2a3e"),-.175,WH/2,S/2-.175);
const pl=add(new THREE.PlaneGeometry(S,WH-1.25),M("#ffffff",{x:{map:texPlaster}}),.002,1.25+(WH-1.25)/2,S/2,scene,false);pl.rotation.y=Math.PI/2;
const wa=add(new THREE.PlaneGeometry(S,1.25),M("#ffffff",{r:.6,x:{map:texWains}}),.003,.625,S/2,scene,false);wa.rotation.y=Math.PI/2;
add(new THREE.BoxGeometry(.08,.08,S),M("#5a321c"),.04,1.27,S/2);
add(new THREE.BoxGeometry(S,WH,.35),M("#3b2a3e"),S/2,WH/2,-.175);
add(new THREE.PlaneGeometry(S,WH),M("#ffffff",{r:.85,x:{map:texBrick}}),S/2,WH/2,.002,scene,false);
add(RB(.5,.22,S+.5,.1),M("#e8cdb6",{r:.6}),-.2,WH+.08,S/2-.25);
add(RB(S+.25,.22,.5,.1),M("#e8cdb6",{r:.6}),S/2-.12,WH+.08,-.2);
add(new THREE.BoxGeometry(.06,.16,S),M("#4a2a1a"),.03,.08,S/2);add(new THREE.BoxGeometry(S,.16,.06),M("#4a2a1a"),S/2,.08,.03);

// ---------- pared izquierda ----------
function onLeft(mesh,z,y){mesh.position.set(.02,y,z);mesh.rotation.y=Math.PI/2;scene.add(mesh);return mesh}
const win=new THREE.Group();onLeft(win,6.7,2.25);
add(new THREE.BoxGeometry(3.3,2.0,.12),M("#4a2c1c"),0,0,0,win);
add(new THREE.PlaneGeometry(3.0,1.7),new THREE.MeshBasicMaterial({map:texCity}),0,0,.07,win,false);
const blindMat=M("#d8b48a",{r:.6});for(let i=0;i<9;i++){const b=add(new THREE.BoxGeometry(3.0,.07,.03),blindMat,0,.82-i*.1,.1,win);b.rotation.x=-.5;}
add(new THREE.BoxGeometry(3.4,.12,.25),M("#4a2c1c"),0,-1.0,.12,win);add(new THREE.BoxGeometry(.06,1.7,.05),M("#4a2c1c"),0,0,.09,win);
const winLight=new THREE.PointLight("#ff9a6a",14,9,1.6);winLight.position.set(1.4,2.4,6.7);scene.add(winLight);
const cork=new THREE.Group();onLeft(cork,4.6,1.95);add(new THREE.BoxGeometry(1.5,1.0,.06),M("#6a4128"),0,0,0,cork);add(new THREE.PlaneGeometry(1.38,.88),M("#fff",{x:{map:texCork}}),0,0,.035,cork,false);
const notes=new THREE.Group();onLeft(notes,9.0,2.4);["#ffe066","#ff9ec7","#8fe3b0","#ffe066","#9cc7ff","#ffb36b"].forEach((c,i)=>{const n=add(new THREE.BoxGeometry(.32,.32,.015),M(c,{r:.9}),(i%3)*.38-.38,Math.floor(i/3)*-.4+.2,0,notes,false);n.rotation.z=(srnd()-.5)*.25});
const sign=new THREE.Group();onLeft(sign,3.0,3.45);add(RB(3.5,1.05,.12,.08),M("#1d1030"),0,0,0,sign);
const signFace=add(new THREE.PlaneGeometry(3.4,1.0),new THREE.MeshBasicMaterial({map:texSign,transparent:true}),0,0,.07,sign,false);
const signLight=new THREE.PointLight("#a46bff",22,9,1.4);signLight.position.set(1.1,3.3,3.0);scene.add(signLight);
// arcade, con su propia luz para que se vea
const arc=new THREE.Group();arc.position.set(.55,0,9.25);arc.rotation.y=Math.PI/2;scene.add(arc);
add(RB(.85,1.9,.75,.06),M("#5a2a7a",{r:.45,x:{emissive:"#2a0f3a",emissiveIntensity:.8}}),0,.95,0,arc);add(RB(.9,.32,.8,.05),M("#2a1238"),0,1.98,0,arc);
add(new THREE.PlaneGeometry(.72,.24),new THREE.MeshBasicMaterial({color:"#ffd34d",toneMapped:false}),0,1.98,.41,arc,false);
[-.44,.44].forEach(x=>add(new THREE.BoxGeometry(.03,1.8,.03),new THREE.MeshBasicMaterial({color:"#ff5fd2",toneMapped:false}),x,.95,.38,arc,false));
const arcScreen=canvasTex(128,110,(g,w,h)=>{g.fillStyle="#0b0820";g.fillRect(0,0,w,h);g.fillStyle="#d08bff";const inv=["00100000100","00010001000","00111111100","01101110110","11111111111","10111111101","10100000101","00011011000"];inv.forEach((r,y)=>[...r].forEach((c,x)=>{if(c==="1")g.fillRect(20+x*8,22+y*8,7,7)}))});
const as=add(new THREE.PlaneGeometry(.6,.5),new THREE.MeshBasicMaterial({map:arcScreen,toneMapped:false}),0,1.45,.33,arc,false);as.rotation.x=-.25;
add(new THREE.BoxGeometry(.8,.12,.3),M("#2a1238"),0,1.08,.45,arc);[["#ff4d6d",-.2],["#ffd34d",0],["#4dd2ff",.2]].forEach(([c,x])=>add(new THREE.CylinderGeometry(.04,.04,.04,12),M(c,{x:{emissive:c,emissiveIntensity:.9}}),x,1.16,.48,arc));
add(new THREE.CylinderGeometry(.02,.02,.14,8),M("#222"),-.3,1.2,.45,arc);
const arcLight=new THREE.PointLight("#ff6ad5",9,4.5,1.3);arcLight.position.set(1.5,1.7,9.25);scene.add(arcLight);

// ---------- pared del fondo: estantería, lámpara, panel, racks ----------
const shelf=new THREE.Group();shelf.position.set(1.5,0,.3);scene.add(shelf);const wood=M("#7a4a2a",{r:.6});
add(new THREE.BoxGeometry(1.7,.07,.5),wood,0,2.95,0,shelf);[[-0.85],[0.85]].forEach(([x])=>add(new THREE.BoxGeometry(.07,2.95,.5),wood,x,1.475,0,shelf));add(new THREE.BoxGeometry(1.7,2.95,.04),M("#5a341e"),0,1.475,-.23,shelf);
const bookCols=["#c0392b","#2e86de","#f6b93b","#38a169","#8e44ad","#e17055","#00a8a8","#d6a2e8"];
for(let s=0;s<4;s++){const y=.1+s*.72;add(new THREE.BoxGeometry(1.66,.05,.48),wood,0,y,0,shelf);let x=-.78;while(x<.6){const bw=.06+srnd()*.06,bh=.38+srnd()*.2;const b=add(new THREE.BoxGeometry(bw,bh,.32),M(bookCols[Math.floor(srnd()*8)],{r:.8}),x+bw/2,y+.025+bh/2,.02,shelf);if(srnd()>.85)b.rotation.z=.18;x+=bw+.01;}}
function plant(parent,x,y,z,s=1,pot="#c4643c"){const gp=new THREE.Group();gp.position.set(x,y,z);gp.scale.setScalar(s);parent.add(gp);add(new THREE.CylinderGeometry(.2,.15,.32,16),M(pot,{r:.6}),0,.16,0,gp);add(new THREE.CylinderGeometry(.18,.18,.03,16),M("#3b2516"),0,.31,0,gp);
  const lc=["#2f8f4e","#3fae5e","#257a40"];for(let i=0;i<9;i++){const a=i/9*Math.PI*2,r=.1+srnd()*.1;const l=add(new THREE.SphereGeometry(.13+srnd()*.06,10,8),M(lc[i%3],{r:.7}),Math.cos(a)*r,.45+srnd()*.35,Math.sin(a)*r,gp);l.scale.set(1,1.5,.6);l.rotation.set(srnd(),a,srnd()*.6)}return gp}
plant(shelf,.45,2.98,0,.7);plant(shelf,-.5,2.18,.05,.5,"#d9c3a0");
for(let i=0;i<14;i++)add(new THREE.SphereGeometry(.08,8,6),M(i%2?"#2f8f4e":"#3fae5e"),2.15+srnd()*.2,3.0-i*.12,.32+srnd()*.1);
const lamp=new THREE.Group();lamp.position.set(3.05,0,.65);scene.add(lamp);add(new THREE.CylinderGeometry(.22,.26,.06,20),M("#3a2a20",{m:.4,r:.4}),0,.03,0,lamp);add(new THREE.CylinderGeometry(.025,.025,1.9,10),M("#3a2a20",{m:.5,r:.4}),0,.98,0,lamp);
const lampShade=add(new THREE.CylinderGeometry(.22,.38,.42,24,1,true),new THREE.MeshStandardMaterial({color:"#ffd9a0",emissive:"#ffb25a",emissiveIntensity:.75,side:THREE.DoubleSide}),0,2.02,0,lamp,false);
const lampLight=new THREE.PointLight("#ffb367",11,7,1.5);lampLight.position.set(3.05,1.9,.75);scene.add(lampLight);
// la lámpara se prende y se apaga con un click, y cada navegador recuerda cómo la dejó
const lampHit=add(new THREE.CylinderGeometry(.42,.42,2.4,12),new THREE.MeshBasicMaterial({visible:false}),0,1.2,0,lamp,false);
const LAMPARA_KEY="office.lampara";
function lamparaGuardada(){try{return localStorage.getItem(LAMPARA_KEY)!=="apagada"}catch(e){return true}}
function guardarLampara(v){try{localStorage.setItem(LAMPARA_KEY,v?"prendida":"apagada")}catch(e){/* sin dónde guardarla, vale hasta recargar */}}
let lamparaPrendida=true;
function prenderLampara(v){lamparaPrendida=v;lampShade.material.emissiveIntensity=v?.75:0;lampLight.intensity=v?11:0}
function tocarLampara(){prenderLampara(!lamparaPrendida);guardarLampara(lamparaPrendida)}
prenderLampara(lamparaGuardada());
const pnl=new THREE.Group();pnl.position.set(8.0,2.45,.06);scene.add(pnl);add(RB(2.95,2.5,.1,.06),M("#0f121c"),0,0,0,pnl);const pnlFace=add(new THREE.PlaneGeometry(2.82,2.35),new THREE.MeshBasicMaterial({map:texPanel,toneMapped:false}),0,0,.06,pnl,false);
// racks, en la esquina del fondo y detrás de todos los escritorios: el del fondo es la memoria y el de adelante el
// procesador. Cada uno enciende, de abajo para arriba, las filas de su porcentaje en uso; las encendidas titilan más rápido
// cuantas más sesiones están trabajando
const RACK_FILAS=9,LED_APAGADO="#2a2d36",LED_SIN_MEDIDA="#5b606c";
const colorRack=p=>p>=85?"#ff4d4d":p>=60?"#ffb02e":"#3dff7a";
// una medida que no es un porcentaje entero es una medida que no vino: el rack queda en gris, nunca con la barra anterior
function pintarRack(r,p){const ok=Number.isInteger(p)&&p>=0&&p<=100,n=ok?Math.round(p*RACK_FILAS/100):0;r.pct=ok?p:null;
  r.leds.forEach(m=>{m.userData.on=m.userData.fila<n;m.material.color.set(m.userData.on?colorRack(p):ok?LED_APAGADO:LED_SIN_MEDIDA)})}
function pintarRacks(maq){const m=maq&&typeof maq==="object"?maq:{};racks.forEach(r=>pintarRack(r,m[r.tipo]));if(rackVisto)rackTag.textContent=textoRack(rackVisto)}
function textoRack(r){const m=r.tipo==="memoria"?(r.pct==null?"Memoria: no medida":"Memoria en uso: "+r.pct+" %"):(r.pct==null?"Procesador: no medido":"Procesador: "+r.pct+" %");return [m,...turnosRack.map(renglonTurno)].join("\n")}
// quién corre una ejecución grande y cuántas suites: un renglón por cada una, debajo de la medida; lo que no vino no se inventa
let turnosRack=[];
function pintarTurno(t){turnosRack=Array.isArray(t)?t.filter(x=>x&&typeof x==="object"):[];if(rackVisto)rackTag.textContent=textoRack(rackVisto)}
function renglonTurno(x){return "Turno de tarea pesada: "+(typeof x.sesion==="string"&&x.sesion?x.sesion:"una sesión sin nombre")+", "+(Number.isInteger(x.suites)?x.suites+(x.suites===1?" suite":" suites"):"suites sin contar")}
// un led apagado no titila, y con el movimiento reducido el encendido queda fijo
function ledVisto(m,i,t){return m.userData.on&&ledRate&&!reduce?Math.sin(t*ledRate*(1+i%5*.3)+i*1.7)>-.5:true}
// la etiqueta de un rack se ve mientras el mouse lo apunta, o desde que el dedo lo toca hasta que toca otra cosa
let rackVisto=null;
function verRack(r,e){rackVisto=r;if(!r){rackTag.style.display="none";return}const b=stage.getBoundingClientRect();rackTag.textContent=textoRack(r);rackTag.style.left=(e.clientX-b.left)+"px";rackTag.style.top=(e.clientY-b.top-14)+"px";rackTag.style.display="block"}
const leds=[];function rack(x,z,tipo,rot=0){const g=new THREE.Group();g.position.set(x,0,z);g.rotation.y=rot;scene.add(g);add(RB(.75,2.05,.7,.04),M("#22252f",{r:.45,m:.3}),0,1.025,0,g);const r={tipo,leds:[],pct:null,g};
  for(let u=0;u<9;u++){add(new THREE.BoxGeometry(.62,.16,.02),M("#14161d"),0,.25+u*.2,.355,g);for(let k=0;k<3;k++){const m=new THREE.Mesh(new THREE.BoxGeometry(.04,.03,.02),new THREE.MeshBasicMaterial({color:LED_SIN_MEDIDA,toneMapped:false}));m.userData={fila:u,on:false};m.position.set(.18+k*.06,.25+u*.2,.37);g.add(m);leds.push(m);r.leds.push(m);}}
  // lo que se apunta: el rack entero, invisible, como la lámpara
  r.hit=add(new THREE.BoxGeometry(.8,2.1,.75),new THREE.MeshBasicMaterial({visible:false}),0,1.05,0,g,false);return r;}
const racks=[rack(.38,.95,"memoria",Math.PI/2),rack(.38,1.75,"procesador",Math.PI/2)];plant(scene,9.45,0,2.35,1.1);
const rackDe=h=>(h&&racks.find(r=>r.hit===h.object))||null;
// la etiqueta tiene el aspecto de las de las personas, pero no es una: no entra en su reparto ni recibe el mouse
const rackTag=document.createElement("div");rackTag.className="rackTag";rackTag.style.cssText="position:absolute;display:none;transform:translate(-50%,-100%);pointer-events:none;z-index:2;background:rgba(24,20,34,.93);border:1px solid rgba(255,255,255,.14);border-radius:12px;padding:6px 11px;box-shadow:0 6px 18px rgba(0,0,0,.45);white-space:pre;color:#f4eefc;font:600 12.5px/1.2 var(--display)";labelsEl.appendChild(rackTag);

// ---------- centro: alfombra, mesita, sofá ----------
const rug=add(new THREE.PlaneGeometry(4.0,3.6),M("#fff",{r:.95,x:{map:texRug}}),5.6,.012,5.4,scene,false);rug.rotation.x=-Math.PI/2;
const tbl=new THREE.Group();tbl.position.set(6.2,0,5.6);scene.add(tbl);add(new THREE.CylinderGeometry(.55,.55,.07,32),M("#7a4426",{r:.45}),0,.62,0,tbl);add(new THREE.CylinderGeometry(.07,.09,.58,12),M("#5a321c"),0,.31,0,tbl);add(new THREE.CylinderGeometry(.3,.34,.05,24),M("#5a321c"),0,.03,0,tbl);
function mug(parent,x,y,z,c="#f2ede4"){const g=new THREE.Group();g.position.set(x,y,z);parent.add(g);add(new THREE.CylinderGeometry(.09,.08,.17,16),M(c,{r:.4}),0,.085,0,g);add(new THREE.TorusGeometry(.05,.015,8,16),M(c,{r:.4}),.1,.09,0,g);add(new THREE.CylinderGeometry(.075,.075,.01,16),M("#4a2a14"),0,.16,0,g,false);return g}
mug(tbl,0,.655,0);
[["#2e86de",.0],["#f6b93b",.06],["#c0392b",.12]].forEach(([c,y],i)=>add(RB(.34,.06,.26,.01),M(c),.25,.68+y,.12,tbl).rotation.y=i*.2);
const steam=[];for(let i=0;i<6;i++){const s=new THREE.Mesh(new THREE.SphereGeometry(.05,8,6),new THREE.MeshBasicMaterial({color:"#ffffff",transparent:true,opacity:.35,depthWrite:false}));scene.add(s);steam.push({m:s,ph:i/6});}
// el sofá, contra la pared del fondo para no tapar a nadie
const sofa=new THREE.Group();sofa.position.set(5.6,0,4.0);sofa.rotation.y=Math.PI;scene.add(sofa);const lea=M("#7b3f22",{r:.38,m:.05}),lea2=M("#8d4a28",{r:.35,m:.05});
add(RB(2.5,.42,.95,.12),lea,0,.33,0,sofa);add(RB(2.5,.85,.3,.14),lea,0,.75,.38,sofa);[-1.2,1.2].forEach(x=>add(RB(.3,.62,.95,.13),lea,x,.55,0,sofa));[-.55,.55].forEach(x=>{add(RB(1.05,.16,.7,.08),lea2,x,.62,-.08,sofa);add(RB(1.0,.5,.16,.08),lea2,x,.98,.2,sofa)});
[[-1.15,-.4],[1.15,-.4],[-1.15,.4],[1.15,.4]].forEach(([x,z])=>add(new THREE.CylinderGeometry(.04,.03,.12,8),M("#2a1a10"),x,.06,z,sofa));
plant(scene,1.0,0,9.6,1.1);plant(scene,9.4,0,9.4,1.2,"#b8573a");

// ---------- puestos y personajes ----------
const woodDesk=M("#e4c79c",{r:.55}),woodDesk2=M("#cfae80",{r:.6}),beige=M("#e6dcc4",{r:.5}),beige2=M("#d3c7ab",{r:.55});
// los lugares los manda office.js según cuántas sesiones haya (hasta 10); la sesión de orden N ocupa el lugar N
const FIVE=[[5.6,1.45,0],[1.95,3.1,Math.PI/2],[8.75,6.9,Math.PI/2],[1.95,7.0,Math.PI/2],[5.3,8.55,0]];
const puestos=()=>{const m=T.meta();return m&&Array.isArray(m.puestos)&&m.puestos.length?m.puestos:FIVE};
const LOOKS=[{pelo:"short",pelocol:"#2b1a10",piel:"#f0c39d"},{pelo:"cap",gorra:"#2e4a86",piel:"#c98f66"},{pelo:"curly",pelocol:"#1c140f",piel:"#8d5a3b",lentes:true},{pelo:"afro",pelocol:"#1c140f",piel:"#a8714b"},{pelo:"short",pelocol:"#7a3b1f",piel:"#e0b08a",barba:true}];
function crearPuesto(agent,i,slot){
  const [x,z,rot]=slot,look=LOOKS[i%LOOKS.length],ropa=T.SHIRT[i%T.SHIRT.length];
  const st=new THREE.Group();st.position.set(x,0,z);st.rotation.y=rot;scene.add(st);
  add(RB(2.1,.09,.95,.03),woodDesk,0,.78,-.68,st);
  add(RB(.55,.72,.85,.03),woodDesk2,.72,.37,-.68,st);[.2,.42,.63].forEach(y=>{add(new THREE.BoxGeometry(.5,.005,.01),M("#9b7a52"),.72,y+.08,-.25,st,false);add(new THREE.BoxGeometry(.16,.03,.03),M("#6a4a2a",{m:.4}),.72,y-.02,-.24,st)});
  add(new THREE.BoxGeometry(.06,.72,.85),woodDesk2,-1.0,.37,-.68,st);add(new THREE.BoxGeometry(1.4,.4,.03),woodDesk2,-.3,.55,-1.1,st);
  const crt=new THREE.Group();crt.position.set(-.15,.83,-.82);st.add(crt);
  add(RB(.66,.56,.42,.06),beige,0,.34,.05,crt);add(RB(.5,.44,.35,.08),beige2,0,.32,-.28,crt);add(RB(.34,.06,.3,.02),beige2,0,.03,-.05,crt);add(new THREE.BoxGeometry(.14,.06,.14),beige2,0,.08,-.05,crt);
  const scr=canvasTex(160,120,()=>{});add(new THREE.PlaneGeometry(.52,.4),new THREE.MeshBasicMaterial({map:scr,toneMapped:false}),0,.35,.265,crt,false);
  add(new THREE.BoxGeometry(.04,.02,.01),M("#3ddc84",{x:{emissive:"#3ddc84",emissiveIntensity:1}}),.24,.1,.265,crt,false);
  add(RB(.62,.04,.2,.015),beige,-.15,.845,-.38,st);for(let r=0;r<3;r++)add(new THREE.BoxGeometry(.54,.012,.04),beige2,-.15,.87,-.44+r*.055,st,false);
  add(RB(.08,.035,.12,.015),beige,.3,.84,-.38,st);add(new THREE.BoxGeometry(.2,.005,.22),M("#3a4466"),.3,.825,-.38,st,false);
  mug(st,.62,.825,-.85,["#f2ede4","#3d6fb6","#e8b04a","#d9534f","#7b4fc2"][i%5]);
  if(i%2===0)plant(st,-.85,.825,-.85,.45);else{add(new THREE.CylinderGeometry(.06,.06,.14,12),M("#4a5a7a"),-.85,.895,-.85,st);[["#e74c3c",-.02],["#f1c40f",.02],["#2e86de",0]].forEach(([c,dx])=>{const p=add(new THREE.CylinderGeometry(.008,.008,.2,6),M(c),-.85+dx,.98,-.85+dx,st);p.rotation.z=dx*4});}
  add(new THREE.BoxGeometry(.24,.02,.32),M("#f4f1ea"),.35,.835,-.75,st,false);
  const chair=new THREE.Group();chair.position.set(0,0,.18);st.add(chair);const cm=M("#3b3550",{r:.6});
  add(RB(.62,.1,.58,.05),cm,0,.5,0,chair);add(RB(.58,.6,.1,.05),cm,0,.86,.3,chair);add(new THREE.CylinderGeometry(.035,.035,.38,8),M("#222",{m:.6,r:.3}),0,.27,0,chair);
  for(let k=0;k<5;k++){const a=k/5*Math.PI*2;const leg=add(new THREE.BoxGeometry(.05,.04,.32),M("#222",{m:.6,r:.3}),Math.sin(a)*.15,.07,Math.cos(a)*.15,chair);leg.rotation.y=a;add(new THREE.SphereGeometry(.04,8,6),M("#111"),Math.sin(a)*.3,.04,Math.cos(a)*.3,chair);}
  const p=crearPersonaje(look,ropa);p.position.set(0,0,.18);st.add(p);
  // aviso en el piso cuando espera la firma del dueño
  const ring=add(new THREE.RingGeometry(.55,.68,40),new THREE.MeshBasicMaterial({color:"#ffa53d",transparent:true,opacity:.0,toneMapped:false,side:THREE.DoubleSide}),0,.02,.18,st,false);ring.rotation.x=-Math.PI/2;
  const hit=new THREE.Mesh(new THREE.BoxGeometry(1.2,1.8,1.4),new THREE.MeshBasicMaterial({visible:false}));hit.position.set(0,.9,0);st.add(hit);
  // el globito sobre la cabeza: un círculo que mira siempre a la cámara
  const globoTex=canvasTex(256,256,()=>{}),globo=new THREE.Sprite(new THREE.SpriteMaterial({map:globoTex,transparent:true,toneMapped:false}));
  globo.position.set(0,2.35,.18);globo.visible=false;st.add(globo);
  return {st,screen:scr,person:p,hit,ring,globo,globoTex,agent,ropa,anchor:new THREE.Vector3(0,1.85,.18),headP:new THREE.Vector3(0,1.5,.2),t0:i*1.7};
}
function crearPersonaje(a,ropa){
  const g=new THREE.Group(),skin=M(a.piel,{r:.6}),hood=M(ropa,{r:.8}),pants=M("#2d3550",{r:.8}),dark=M("#1c1c24",{r:.5});
  [-.12,.12].forEach(x=>{const th=add(new THREE.CapsuleGeometry(.09,.3,6,10),pants,x,.56,-.12,g);th.rotation.x=Math.PI/2;add(new THREE.CapsuleGeometry(.08,.3,6,10),pants,x,.32,-.33,g);add(RB(.13,.08,.22,.03),M("#f0f0f0"),x,.06,-.38,g)});
  const up=new THREE.Group();up.position.set(0,.55,.02);g.add(up);
  const torso=add(new THREE.CapsuleGeometry(.24,.28,8,16),hood,0,.33,0,up);torso.scale.set(1,1,.82);
  add(new THREE.TorusGeometry(.17,.06,8,20),hood,0,.6,.06,up).rotation.x=Math.PI/2.4;
  add(new THREE.CylinderGeometry(.09,.1,.1,12),skin,0,.66,0,up);
  const head=new THREE.Group();head.position.set(0,.93,-.02);up.add(head);
  add(new THREE.SphereGeometry(.28,24,18),skin,0,0,0,head);[-.27,.27].forEach(x=>add(new THREE.SphereGeometry(.06,10,8),skin,x,-.02,0,head));
  const hc=M(a.pelocol||"#1c140f",{r:.85});
  if(a.pelo==="cap"){add(new THREE.SphereGeometry(.295,24,14,0,Math.PI*2,0,Math.PI/2),M(a.gorra,{r:.7}),0,.02,0,head);const brim=add(new THREE.CylinderGeometry(.2,.2,.03,20,1,false,0,Math.PI),M(a.gorra,{r:.7}),0,.04,-.24,head);brim.rotation.y=Math.PI/2;add(new THREE.SphereGeometry(.035,8,6),M(a.gorra),0,.31,0,head)}
  else if(a.pelo==="curly"){for(let i=0;i<26;i++){const th=srnd()*Math.PI*2,ph=srnd()*1.15;add(new THREE.SphereGeometry(.075,8,6),hc,Math.sin(ph)*Math.cos(th)*.28,Math.cos(ph)*.28+.02,Math.sin(ph)*Math.sin(th)*.28+.03,head)}}
  else if(a.pelo==="afro"){const af=add(new THREE.SphereGeometry(.36,20,14),hc,0,.1,.06,head);af.scale.set(1,.9,1)}
  else{add(new THREE.SphereGeometry(.3,20,12,0,Math.PI*2,0,Math.PI*.55),hc,0,.03,.02,head)}
  if(a.barba){const b=add(new THREE.SphereGeometry(.27,18,12,0,Math.PI*2,Math.PI*.55,Math.PI*.4),hc,0,-.02,-.02,head);b.scale.set(1.02,1,1.02)}
  if(a.lentes)[-.1,.1].forEach(x=>{const r=add(new THREE.TorusGeometry(.065,.012,6,16),M("#1a1a1a"),x,.02,-.27,head);r.rotation.y=0});
  const hpm=M("#2a2a33",{r:.4,m:.2});add(new THREE.TorusGeometry(.31,.03,8,24,Math.PI),hpm,0,.02,0,head);
  [-.3,.3].forEach(x=>{const c=add(new THREE.CylinderGeometry(.1,.1,.08,16),hpm,x,0,0,head);c.rotation.z=Math.PI/2;add(new THREE.CylinderGeometry(.07,.07,.085,16),M(ropa,{r:.5}),x*1.03,0,0,head).rotation.z=Math.PI/2});
  [-.09,.09].forEach(x=>add(new THREE.SphereGeometry(.03,8,6),dark,x,.02,-.26,head));add(new THREE.SphereGeometry(.04,8,6),skin,0,-.05,-.28,head);
  const arms=[-1,1].map(s=>{const pv=new THREE.Group();pv.position.set(s*.27,.52,0);up.add(pv);add(new THREE.CapsuleGeometry(.075,.3,6,10),hood,0,-.2,0,pv);add(new THREE.SphereGeometry(.07,10,8),skin,0,-.43,0,pv);return pv});
  g.userData={up,head,arms};return g;
}

// la pantalla de cada puesto cuenta su estado
function drawScreen(d,t){const {g}=d.screen.userData,w=160,h=120,e=d.agent.estado;
  if(e==="firma"||e==="pregunta"){const on=Math.floor(t*2.5)%2;g.fillStyle=on?"#5a3200":"#7a4600";g.fillRect(0,0,w,h);g.strokeStyle="#ffd08a";g.lineWidth=4;g.beginPath();for(let x=26;x<120;x+=4)g.lineTo(x,70+Math.sin(x/7+t*3)*10);g.stroke();g.fillStyle="#ffa53d";g.save();g.translate(126,50);g.rotate(.7);g.fillRect(-4,-22,8,34);g.beginPath();g.moveTo(-4,12);g.lineTo(4,12);g.lineTo(0,20);g.fill();g.restore();g.fillStyle="#ffe2b8";g.font="700 15px monospace";g.fillText("TU FIRMA",40,106);}
  else if(e==="prueba"){g.fillStyle="#0f1a33";g.fillRect(0,0,w,h);const n=Math.floor(t*1.6+d.t0)%6;for(let r=0;r<5;r++){const y=14+r*21;g.strokeStyle="#7fb2ff";g.lineWidth=2;g.strokeRect(14,y,14,14);g.fillStyle="#3a4a70";g.fillRect(38,y+4,70+((r*37)%40),6);if(r<n){g.fillStyle="#3ddc84";g.fillRect(14,y,14,14);g.strokeStyle="#0d2a18";g.lineWidth=3;g.beginPath();g.moveTo(17,y+7);g.lineTo(20,y+11);g.lineTo(26,y+3);g.stroke();}}}
  else if(e==="espera"){g.fillStyle="#141226";g.fillRect(0,0,w,h);const r=(t*.5)%1;g.save();g.translate(80,60);g.rotate(r>.85?(r-.85)/.15*Math.PI:0);g.strokeStyle="#c9c2ea";g.lineWidth=3;g.beginPath();g.moveTo(-18,-30);g.lineTo(18,-30);g.lineTo(-18,30);g.lineTo(18,30);g.closePath();g.stroke();g.fillStyle="#c9c2ea";const k=Math.min(r/.85,1);g.beginPath();g.moveTo(-14*(1-k),-26+26*k);g.lineTo(14*(1-k),-26+26*k);g.lineTo(0,0);g.fill();g.beginPath();g.moveTo(0,26-24*k);g.lineTo(14*k+2,26);g.lineTo(-14*k-2,26);g.fill();g.restore();}
  else if(e==="coordina"){g.fillStyle="#1f0f22";g.fillRect(0,0,w,h);g.strokeStyle="#ff8fd0";g.lineWidth=2;const B=[[60,10],[12,74],[60,74],[108,74]];B.forEach(([x,y],i)=>{g.globalAlpha=.55+.45*Math.abs(Math.sin(t*2+i));g.strokeRect(x,y,40,24)});g.globalAlpha=1;g.beginPath();g.moveTo(80,34);g.lineTo(80,54);g.moveTo(32,54);g.lineTo(128,54);[32,80,128].forEach(x=>{g.moveTo(x,54);g.lineTo(x,74)});g.stroke();}
  else if(e==="libre"){g.fillStyle="#06070d";g.fillRect(0,0,w,h);g.fillStyle="#5a6a9a";g.font="700 12px monospace";g.fillText("zZ",80+Math.sin(t*.7)*55-8,60+Math.cos(t*.9)*35);}
  else if(e==="parada"){g.fillStyle="#161208";g.fillRect(0,0,w,h);g.fillStyle="#c9b458";g.fillRect(58,36,14,48);g.fillRect(88,36,14,48);g.font="700 14px monospace";g.fillText("PARADA",54,106);}
  else{g.fillStyle="#0e1426";g.fillRect(0,0,w,h);const cols=["#7fe0b0","#7fb2ff","#ffcf6e","#ff8fb1","#c7a2ff"];const off=(t*26+d.t0*40)%12;for(let i=-1;i<11;i++){const yy=10+i*12-off,sl=Math.floor(i+t*26/12+d.t0*3);let x=8+(sl%3)*10;for(let k=0;k<3;k++){const ww=10+((sl*7+k*13)%30);g.fillStyle=cols[(sl+k)%5];g.fillRect(x,yy,ww,5);x+=ww+5;}}if(Math.floor(t*2)%2){g.fillStyle="#fff";g.fillRect(140,104,6,9);}}
  d.screen.needsUpdate=true;}

// el cuerpo según el estado: los brazos siempre sobre el escritorio, salvo para pedir la firma
function animar(d,t){const {up,head,arms}=d.person.userData,e=d.agent.estado,k=t+d.t0;let lean=.12,armL=1.25,armR=1.25,zL=.12,zR=-.12,hy=0,hx=.05;
  if(e==="trabajando"){armL=1.25+Math.sin(k*18)*.08;armR=1.25+Math.sin(k*18+1.7)*.08;hx=.08+Math.sin(k*2)*.03;hy=Math.sin(k*.8)*.08}
  else if(e==="prueba"){armL=1.25+Math.sin(k*6)*.05;armR=1.25;hx=.12;hy=Math.sin(k*1.2)*.05}
  else if(e==="coordina"){armR=2.35;zR=-.55;armL=1.15;hx=-.12;hy=.25+Math.sin(k*.9)*.08;lean=.02}
  else if(e==="espera"){lean=-.2+Math.sin(k*1.4)*.02;armL=armR=1.0;zL=.2;zR=-.2;hx=-.1;hy=Math.sin(k*.5)*.15}
  else if(e==="libre"){lean=-.24;armL=armR=1.0;zL=.2;zR=-.2;hx=.3+Math.sin(k*1.2)*.03}
  else if(e==="parada"){lean=-.16;armL=armR=1.05;zL=.18;zR=-.18;hx=.02;hy=Math.sin(k*.4)*.1}
  const globo=globoDe(manoDe(d.agent));ponerGlobo(d,globo,k);
  const ease=(o,v)=>o+(v-o)*.15;up.rotation.x=ease(up.rotation.x,-lean);up.scale.y=1+Math.sin(k*2.2)*.012;
  arms[0].rotation.x=ease(arms[0].rotation.x,armL);arms[1].rotation.x=ease(arms[1].rotation.x,armR);arms[0].rotation.z=ease(arms[0].rotation.z,zL);arms[1].rotation.z=ease(arms[1].rotation.z,zR);
  head.rotation.x=ease(head.rotation.x,-hx);head.rotation.y=ease(head.rotation.y,hy);
  d.ring.material.color.set((globo||globoDe("dueno")).color);d.ring.material.opacity=globo?.45+.4*Math.sin(t*5):0}
// el globito de una persona: se pinta cuando cambia su color, flota y late; la etiqueta sube por encima para no taparlo y
// las de los demás lo esquivan como esquivan una cabeza
function ponerGlobo(d,b,k){d.globo.visible=Boolean(b);d.anchor.set(0,b?2.95:1.85,.18);d.headP.set(0,b?2.35:1.5,b?.18:.2);if(!b){d.globoColor="";return}
  if(d.globoColor!==b.color){d.globoColor=b.color;const {c:cv,g}=d.globoTex.userData,w=cv.width,h=cv.height,r=w/2-10;g.clearRect(0,0,w,h);
    g.beginPath();g.arc(w/2,h/2+4,r,0,Math.PI*2);g.fillStyle="rgba(0,0,0,.35)";g.fill();
    g.beginPath();g.arc(w/2,h/2,r,0,Math.PI*2);g.fillStyle="#ffffff";g.fill();
    g.beginPath();g.arc(w/2,h/2,r-10,0,Math.PI*2);g.fillStyle=b.color;g.fill();
    g.textAlign="center";g.textBaseline="middle";g.font="118px "+FONT;g.fillText(b.icono,w/2,h/2+6);d.globoTex.needsUpdate=true}
  const late=.7*(1+.1*Math.sin(k*5));d.globo.scale.set(late,late,1);d.globo.position.y=2.35+Math.sin(k*2)*.06}

// ---------- etiquetas ----------
let desks=[],sel=null;
// el panel de una persona y el de «Pendientes» se cierran como las demás ventanas, y el foco vuelve a lo que lo abrió
function cerrarPanel(){if(panel.hidden)return false;sel=null;panel.hidden=true;panel.classList.remove("wide");desks.forEach(pintarTag);const v=panel.vuelve;panel.vuelve=null;if(v&&v.isConnected)v.focus({preventScroll:true});return true}
T.cerrarPanel=cerrarPanel;PANELES.add(cerrarPanel);
// tocar afuera: un toque que empieza y termina afuera del panel, sin arrastrar (arrastrar gira la sala), y sin la ventana encima
{let abajo=null;document.addEventListener("pointerdown",e=>{abajo=!panel.hidden&&ventana().hidden&&!panel.contains(e.target)&&!e.target.closest(".tag,.ventana")?{x:e.clientX,y:e.clientY}:null},true);
  document.addEventListener("pointerup",e=>{const a=abajo;abajo=null;if(!a||panel.contains(e.target)||Math.hypot(e.clientX-a.x,e.clientY-a.y)>6)return;cerrarPanel()},true);}
const BOT='<svg class="bot" viewBox="0 0 24 24" fill="none" stroke="#c9b6ff" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><rect x="4" y="8" width="16" height="11" rx="4"/><path d="M12 8V4.5"/><circle cx="12" cy="3.5" r="1.2"/><circle cx="9" cy="13" r="1.3" fill="#c9b6ff"/><circle cx="15" cy="13" r="1.3" fill="#c9b6ff"/><path d="M2 12.5v3M22 12.5v3"/></svg>';
// el ícono sobre la cabeza; el de quien corre pruebas es una vuelta (sigue trabajando), no una tilde, que se lee «terminó»
const FX={firma:"!",pregunta:"?",espera:"⌛",esperando:"⌛",coordina:"→",prueba:"↻",libre:"z",parada:"‖"};
function nuevoTag(d){const e=document.createElement("button");e.type="button";e.className="tag";e.innerHTML=BOT+'<div class="tx"><b></b><span class="como"></span><span class="st"><span class="dot"></span><span class="es"></span></span><span class="more"><span class="fin"></span><span class="bar"><i></i></span></span></div><span class="fx"></span>';e.onclick=()=>abrir(d.agent.nombre);labelsEl.appendChild(e);d.el=e}
function pintarTag(d){const a=d.agent,m=manoDe(a),s0=T.AST[a.estado]||[a.estado||"","#999"],
  // con la mano levantada por otra cosa que su pantalla, la etiqueta dice a quién espera, con el color de su aro
  s=m&&a.manoEtiqueta&&a.estado!=="firma"&&a.estado!=="pregunta"?[a.manoEtiqueta,globoDe(m).color]:s0;d.el.style.setProperty("--c",s[1]);d.el.style.setProperty("--outfit",d.ropa);d.el.querySelector("b").textContent=a.nombre||"";d.el.querySelector(".como").replaceChildren(...(a.comoTrabaja&&a.comoTrabaja!==s[0]?[T.iconoComo(a.comoTrabaja),a.comoTrabaja]:[]));
  d.el.querySelector(".es").textContent=s[0]+(a.mientras?" · y algo más":"");const f=T.finTxt(a),fin=d.el.querySelector(".fin");fin.replaceChildren();
  let md=d.el.querySelector(".mod");if(!md){md=document.createElement("span");md.className="mod";fin.before(md);}md.textContent=modeloDe(a);md.title=(a&&a.modeloCompleto)||"";md.hidden=!md.textContent;
  if(f){fin.append(f.hora);if(f.dif){const x=document.createElement("em");x.className=f.cls;x.textContent=" · "+f.dif;fin.append(x);}}
  const bar=d.el.querySelector(".bar");bar.hidden=a.avance==null;bar.firstChild.style.width=(a.avance||0)+"%";
  const fx=d.el.querySelector(".fx");fx.textContent=FX[a.estado]||"";d.el.classList.toggle("alert",Boolean(m));d.el.classList.toggle("alert-coord",m==="coordinadora");d.el.classList.toggle("sel",sel===a.nombre);d.el.setAttribute("aria-label",(a.nombre||"")+": "+s[0]);}
const tmp=new THREE.Vector3();
function ubicarTags(){const W=stage.clientWidth,H=stage.clientHeight,cmp=stage.classList.contains("compact"),hr=cmp?11:20;
  const P=desks.map(d=>{d.el.classList.remove("chica");tmp.copy(d.anchor);d.st.localToWorld(tmp);tmp.project(cam);const ax=(tmp.x+1)/2*W,ay=(1-tmp.y)/2*H;tmp.copy(d.headP);d.st.localToWorld(tmp);tmp.project(cam);
    return {d,ax,ay,hx:(tmp.x+1)/2*W,hy:(1-tmp.y)/2*H,w:d.el.offsetWidth,h:d.el.offsetHeight}});
  P.sort((a,b)=>b.ay-a.ay);const puestos=[];
  const choca=(x,y,w,h,yo)=>{const L=x-w/2,R=x+w/2,T=y-h;if(L<2||R>W-2||T<2||y>H-2)return true;
    if(P.some(q=>q!==yo&&q.hx+hr>L&&q.hx-hr<R&&q.hy+hr>T&&q.hy-hr<y))return true;
    return puestos.some(o=>o.x-o.w/2<R+4&&o.x+o.w/2>L-4&&o.y-o.h<y+4&&o.y>T-4)};
  // de abajo hacia arriba: sobre su cabeza; si choca, al costado; si no, un escalón más arriba
  const buscar=(p,escalones)=>{const sx=p.w/2+hr+4,cands=[[0,0],[-sx,p.h*.5],[sx,p.h*.5],[-sx,0],[sx,0]];
    for(let up=0;up<escalones;up++)for(const [dx,dy] of cands){const x=Math.min(Math.max(p.ax+dx,p.w/2+2),W-p.w/2-2),y=p.ay+dy-up*(p.h*.5+4);if(!choca(x,y,p.w,p.h,p))return [x,y]}
    return null};
  // el hueco libre de la sala más cerca de su cabeza
  const hueco=p=>{const libres=[];for(let y=p.h+2;y<=H-2;y+=12)for(let x=p.w/2+2;x<=W-p.w/2-2;x+=12)libres.push([x,y]);
    libres.sort((a,b)=>Math.hypot(a[0]-p.ax,a[1]-p.ay)-Math.hypot(b[0]-p.ax,b[1]-p.ay));return libres.find(([x,y])=>!choca(x,y,p.w,p.h,p))||null};
  P.forEach(p=>{let pos=buscar(p,8);
    // sin lugar: se achica (el nombre y su estado) y vuelve a buscar; nunca queda encima de otra mientras haya un hueco
    if(!pos){p.d.el.classList.add("chica");p.w=p.d.el.offsetWidth;p.h=p.d.el.offsetHeight;pos=buscar(p,16)||hueco(p)}
    if(!pos)pos=[p.ax,p.ay];puestos.push({x:pos[0],y:pos[1],w:p.w,h:p.h});
    const el=p.d.el,beside=Math.abs(pos[0]-p.ax)>p.w/4;el.style.left=pos[0]+"px";el.style.top=pos[1]+"px";el.style.setProperty("--stem",beside?"0px":Math.max(0,p.ay-pos[1])+"px");el.style.zIndex=String(Math.round(p.ay));
    // dónde quedó el globito en la pantalla, para comprobar que ninguna etiqueta lo tapa
    el.setAttribute("data-globo",p.d.globo.visible?Math.round(p.hx)+","+Math.round(p.hy):"")})}

// ---------- detalle de la sesión: la misma ficha que su tarjeta ----------
// `foto`: lo pidió una foto nueva, no un toque. Mantiene lo que se estaba leyendo y no vuelve a pedir la conversación.
function abrir(nombre,foto=false){panel.classList.remove("wide");const baja=foto&&sel===nombre?panel.scrollTop:0;sel=nombre;const a=T.agents().find(x=>x.nombre===nombre);if(!a){sel=null;panel.hidden=true;return}const s=T.AST[a.estado]||[a.estado||"","#999"];panel.hidden=false;panel.style.setProperty("--c",s[1]);
  panel.innerHTML='<button class="close" type="button" aria-label="Cerrar">×</button><h3></h3><div class="chips"><span class="chip">● <span class="es"></span></span></div>';
  panel.querySelector("h3").textContent=a.nombre;panel.querySelector(".es").textContent=s[0];if(a.comoTrabaja&&a.comoTrabaja!==s[0])panel.querySelector(".chips").append(T.etiquetaComo(a.comoTrabaja));T.pintarFicha(a,panel,true);
  if(!foto)panel.vuelve=document.activeElement;panel.querySelector(".close").onclick=()=>T.cerrarPanel();desks.forEach(pintarTag);
  if(foto)panel.scrollTop=baja}
// ---------- los sobres: quién le habla a quién, unos segundos, sin el texto ----------
const VUELO_MS=3000,MAX_VUELOS=3,vuelos=[],vistos=new Set(),a3=new THREE.Vector3(),b3=new THREE.Vector3();
// el mensaje que cruza es un avioncito de papel del tamaño de un monitor: alas con su pliegue, la cola en V y una quilla azul, con la nariz hacia adelante
const avionGeo=new THREE.BufferGeometry();avionGeo.setAttribute("position",new THREE.Float32BufferAttribute([0,0,1,-.66,.24,-.9,-.17,.05,-.68,0,0,1,.66,.24,-.9,.17,.05,-.68,0,0,1,-.17,.05,-.68,0,-.04,-.46,0,0,1,.17,.05,-.68,0,-.04,-.46,0,0,1,0,-.04,-.46,0,-.3,-.62],3));avionGeo.setAttribute("color",new THREE.Float32BufferAttribute([1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,.66,.78,1,.66,.78,1,.66,.78,1,.66,.78,1,.66,.78,1,.66,.78,1,.12,.44,.92,.12,.44,.92,.12,.44,.92],3));
const avionMat=new THREE.MeshBasicMaterial({vertexColors:true,side:THREE.DoubleSide,toneMapped:false}),bordeGeo=new THREE.EdgesGeometry(avionGeo),bordeMat=new THREE.LineBasicMaterial({color:"#1f6feb",toneMapped:false});
function lanzarSobres(){const nuevos=[];
  for(const s of T.sobres()){if(vistos.has(s.id))continue;vistos.add(s.id);nuevos.push(s)}
  // con la sala fuera de vista no se dibuja: ese mensaje ya pasó
  if(!nuevos.length||!enVista||document.hidden)return;
  const conLugar=nuevos.map(s=>({s,de:desks.find(d=>d.agent.nombre===s.de),a:desks.find(d=>d.agent.nombre===s.a)})).filter(v=>v.de&&v.a&&v.de!==v.a);
  const van=conLugar.slice(-Math.max(0,MAX_VUELOS-vuelos.length)),resto=conLugar.length-van.length;
  van.forEach((v,i)=>{const m=new THREE.Group();m.rotation.order="YXZ";m.scale.setScalar(.55);m.add(new THREE.Mesh(avionGeo,avionMat),new THREE.LineSegments(bordeGeo,bordeMat));scene.add(m);
    const e=document.createElement("button");e.type="button";e.className="sobre";const fila=document.createElement("span"),dib=document.createElement("span");dib.className="dib";dib.append(T.dibujo(T.AVION_ICONO));dib.setAttribute("aria-hidden","true");fila.append(dib,v.s.de+" → "+v.s.a);e.append(fila);e.onclick=()=>abrir(v.s.de);
    if(resto&&i===van.length-1){const x=document.createElement("small");x.textContent="y "+resto+(resto===1?" mensaje más":" mensajes más");e.append(x);}
    labelsEl.appendChild(e);const vuelo={m,e,de:v.de,a:v.a,t0:performance.now()};vuelos.push(vuelo);
    if(reduce)setTimeout(()=>{quitarVuelo(vuelo);despertar()},VUELO_MS);});
  // mientras vuela, la sala se dibuja como si alguien la tocara; después vuelve a su ritmo
  if(van.length){hastaTocando=Math.max(hastaTocando,performance.now()+VUELO_MS);despertar()}}
function quitarVuelo(v){const i=vuelos.indexOf(v);if(i>=0)vuelos.splice(i,1);scene.remove(v.m);v.e.remove()}
// lo que la persona manda desde la ventana: el avioncito sale del frente de la sala (no hay persona de origen) y llega al escritorio
const FRENTE={st:{position:new THREE.Vector3(0,0,7)}};
T.avion=nombre=>{const a=desks.find(d=>d.agent.nombre===nombre);if(!a||!enVista||document.hidden)return;
  const m=new THREE.Group();m.rotation.order="YXZ";m.scale.setScalar(.55);m.add(new THREE.Mesh(avionGeo,avionMat),new THREE.LineSegments(bordeGeo,bordeMat));scene.add(m);
  const e=document.createElement("span");e.className="sobre desdeOficina";const dib=document.createElement("span");dib.className="dib";dib.append(T.dibujo(T.AVION_ICONO));dib.setAttribute("aria-hidden","true");e.append(dib,"Vos → "+nombre);
  labelsEl.appendChild(e);const vuelo={m,e,de:FRENTE,a,t0:performance.now()};vuelos.push(vuelo);
  if(reduce)setTimeout(()=>{quitarVuelo(vuelo);despertar();},VUELO_MS);
  hastaTocando=Math.max(hastaTocando,performance.now()+VUELO_MS);despertar();};
function volar(){const W=stage.clientWidth,H=stage.clientHeight,now=performance.now();
  for(const v of [...vuelos]){const k=reduce?.5:(now-v.t0)/VUELO_MS;if(k>=1){quitarVuelo(v);continue}
    a3.copy(v.de.st.position);b3.copy(v.a.st.position);a3.lerp(b3,k);a3.y=1.7+Math.sin(k*Math.PI)*1.1;v.m.position.copy(a3);v.m.rotation.set(-Math.cos(k*Math.PI)*.3,Math.atan2(b3.x-v.de.st.position.x,b3.z-v.de.st.position.z),Math.sin(k*Math.PI*2)*.25);
    a3.project(cam);v.e.style.left=(a3.x+1)/2*W+"px";v.e.style.top=(1-a3.y)/2*H+"px"}}
const ray=new THREE.Raycaster(),ptr=new THREE.Vector2();let down=null;
renderer.domElement.addEventListener("pointerdown",e=>down=[e.clientX,e.clientY]);
function apuntado(e){const r=renderer.domElement.getBoundingClientRect();ptr.set((e.clientX-r.left)/r.width*2-1,-(e.clientY-r.top)/r.height*2+1);ray.setFromCamera(ptr,cam);return ray.intersectObjects([pnlFace,lampHit,...racks.map(r=>r.hit),...(sitio()?[signFace]:[]),...desks.map(d=>d.hit)])[0]}
// el cartel abre el sitio de la organización, sólo si el perfil trae su dirección
const sitio=()=>T.site();
renderer.domElement.addEventListener("pointermove",e=>{if(e.buttons)return;const h=sitio()&&apuntado(e);renderer.domElement.style.cursor=h&&h.object===signFace?"pointer":""});
renderer.domElement.addEventListener("pointerup",e=>{if(!down||Math.hypot(e.clientX-down[0],e.clientY-down[1])>5)return;const h=apuntado(e);
  // tocar un rack muestra su número, con las dos opciones de «Etiquetas»; tocar otra cosa, o el vacío, lo oculta
  if(e.pointerType==="touch")verRack(rackDe(h),e);
  // en una pantalla táctil, con las etiquetas ocultas, tocar a alguien muestra la suya; el detalle se abre al tocar la etiqueta
  if(stage.classList.contains("solo-mouse")&&e.pointerType==="touch"&&!(h&&(h.object===pnlFace||h.object===signFace||h.object===lampHit||rackDe(h)))){verEtiqueta((h&&desks.find(x=>x.hit===h.object))||null);return}
  if(!h)return;if(h.object===lampHit){tocarLampara();return}if(h.object===pnlFace){abrirTablero();return}if(h.object===signFace){const s=sitio();if(s)window.open(s,"_blank","noopener");return}const d=desks.find(x=>x.hit===h.object);if(d)abrir(d.agent.nombre)});
let mueve=null;renderer.domElement.addEventListener("pointermove",e=>{if(mueve)return;mueve=requestAnimationFrame(()=>{mueve=null;const h=apuntado(e),r=rackDe(h);renderer.domElement.style.cursor=h&&!r?"pointer":"grab";if(e.pointerType!=="touch")verRack(r,e);if(e.pointerType!=="touch"&&stage.classList.contains("solo-mouse"))verEtiqueta((h&&desks.find(x=>x.hit===h.object))||null)})});
// con las etiquetas ocultas se ve sólo la de quien tiene el mouse encima, o la que tocó el dedo
let deskVisto=null;
function verEtiqueta(d){if(deskVisto===d)return;if(deskVisto&&deskVisto.el)deskVisto.el.classList.remove("ver");deskVisto=d;if(d&&d.el)d.el.classList.add("ver")}
stage.addEventListener("pointerleave",e=>{if(e.pointerType!=="touch"){verEtiqueta(null);verRack(null)}});
// el detalle de lo pendiente, plano y legible
function abrirTablero(){sel=null;desks.forEach(pintarTag);const K=T.kanban()||{},meta=T.meta();panel.hidden=false;panel.classList.add("wide");panel.style.setProperty("--c","#9cc2ff");panel.replaceChildren();
  const mk=(t,c,x)=>{const e=document.createElement(t);if(c)e.className=c;if(x!=null)e.textContent=x;return e};
  if(document.activeElement&&!panel.contains(document.activeElement))panel.vuelve=document.activeElement;
  const cl=mk("button","close","×");cl.type="button";cl.setAttribute("aria-label","Cerrar");cl.onclick=()=>T.cerrarPanel();panel.append(cl,mk("h3",null,"Pendientes"));
  const orden=paredEnOrden(K);panel.abiertos=panel.abiertos||new Set();
  const ct=mk("div","counts");orden.forEach(c=>{const k=mk("div","cnt");k.style.setProperty("--k",c.color);k.append(mk("b",null,String(c.n)),mk("span",null,c.nombre));ct.append(k);});panel.append(ct);
  // las historias abiertas en main: el proyecto de la coordinadora con su hora, y los otros proyectos, uno por renglón
  const A=K.abiertas;if(A&&A.linea){if(A.principal)panel.append(mk("h4",null,A.principal.nombre));panel.append(mk("p","m",A.principal?A.principal.detalle:A.linea));if(A.hora)panel.append(mk("p","m",A.hora));if(!A.principal&&A.nota&&A.nota!==A.linea)panel.append(mk("p","m",A.nota));
    if((A.otros||[]).length){panel.append(mk("h4",null,"Otros proyectos"));const ul=mk("ul","list");A.otros.forEach(p=>ul.append(mk("li",null,p.renglon)));panel.append(ul);}}
  const toca=(meta&&meta.teToca)||[];if(toca.length){panel.append(mk("h4","toca","Te toca"));const ul=mk("ul","toca");toca.forEach(t=>ul.append(mk("li",null,t)));panel.append(ul);}
  // el pronóstico (historia 8.339): la curva de lo que queda, un punto por día con foto (los días sin foto no se rellenan),
  // la línea y las altas y los cierres de la semana. Los contadores de arriba no cambian
  const P=K.pronostico;if(P&&P.linea){const bx=mk("div","pronostico"),pts=(P.puntos||[]).filter(p=>p&&typeof p.dia==="string"&&Number.isFinite(p.tareas));
    if(pts.length){const NS="http://www.w3.org/2000/svg",W=320,H=80,nd=(t,a)=>{const n=document.createElementNS(NS,t);Object.entries(a).forEach(([k,v])=>n.setAttribute(k,String(v)));return n},dn=s=>Date.UTC(+s.slice(0,4),+s.slice(5,7)-1,+s.slice(8,10))/864e5,x0=dn(pts[0].dia),span=Math.max(1,dn(pts[pts.length-1].dia)-x0),top=Math.max(1,...pts.map(p=>p.tareas)),X=p=>(8+(W-16)*(dn(p.dia)-x0)/span).toFixed(1),Y=p=>(H-8-(H-16)*p.tareas/top).toFixed(1);
      const sv=nd("svg",{viewBox:"0 0 "+W+" "+H,width:W,height:H,role:"img","aria-label":"Pendientes por día"});sv.appendChild(nd("polyline",{points:pts.map(p=>X(p)+","+Y(p)).join(" "),fill:"none",stroke:"#9cc2ff","stroke-width":2}));
      pts.forEach(p=>{const c=nd("circle",{cx:X(p),cy:Y(p),r:3.5,fill:"#9cc2ff"}),t=nd("title",{});t.textContent=p.dia.slice(8,10)+"/"+p.dia.slice(5,7)+": "+p.tareas;c.appendChild(t);sv.appendChild(c);});bx.append(sv);}
    bx.append(mk("p","m","Pendientes: "+P.linea));if(P.semana)bx.append(mk("p","m","Esta semana: "+P.semana.altas+" altas · "+P.semana.cierres+" cierres"));panel.append(mk("h4",null,"Cómo viene"),bx);}
  // lo que no se está trabajando no estira el detalle: con muchas, se abre a pedido, y sigue abierto cuando llega otra foto
  orden.forEach(c=>{const rows=c.tarjetas;if(!rows.length)return;const h=mk("h4",null,c.nombre+" · "+rows.length);h.style.color=c.color;panel.append(h);
    const lista=()=>{const ul=mk("ul","list");rows.forEach(r=>{const li=mk("li");li.append(Object.assign(mk("b",null,r.titulo||""),{translate:false}));if(c.id==="medio")li.append(mk("span","m",r.accion||""));else{li.append(mk("span","m",[r.quien,r.hora,r.espera?"espera "+r.espera:"",r.marca,r.motivo].filter(Boolean).join(" · ")));if(r.nota)li.append(Object.assign(mk("span","m",r.nota),{translate:false}));}ul.append(li);});return ul;};
    if((c.id==="sinEmpezar"||c.id==="hechos")&&rows.length>5&&!panel.abiertos.has(c.id)){const b=mk("button","verTodos","Ver los "+rows.length);b.type="button";b.onclick=()=>{panel.abiertos.add(c.id);b.replaceWith(lista());};panel.append(b);}
    else panel.append(lista());});
  if(K.medioCaminoLeido)panel.append(mk("p","m",K.medioCaminoLeido));
  if(K.medioCaminoNoSe)panel.append(mk("p","m",K.medioCaminoNoSe));
  if(!orden.some(c=>c.tarjetas.length))panel.append(mk("p","m","No hay nada pendiente en esta máquina."));
  if(meta&&meta.actualizado)panel.append(mk("p","m",stampOf(K,meta)));}

// ---------- luces y postproceso ----------
scene.add(new THREE.HemisphereLight("#ffd6b0","#5a3a6a",1.7));
const sun=new THREE.DirectionalLight("#ffd9b3",3.0);sun.position.set(14,16,9);sun.target.position.set(5,0,5);scene.add(sun,sun.target);
sun.castShadow=true;sun.shadow.mapSize.set(1024,1024);Object.assign(sun.shadow.camera,{left:-9,right:9,top:9,bottom:-9,near:1,far:50});sun.shadow.bias=-.0004;sun.shadow.normalBias=.02;sun.shadow.radius=4;
const fill=new THREE.PointLight("#ff7fb0",8,14,1.5);fill.position.set(6,3.6,6);scene.add(fill);
const rt=new THREE.WebGLRenderTarget(1,1,{samples:2,type:THREE.HalfFloatType});
const composer=new EffectComposer(renderer,rt);composer.addPass(new RenderPass(scene,cam));
const bloom=new UnrealBloomPass(new THREE.Vector2(1,1),.38,.5,.9);composer.addPass(bloom);composer.addPass(new OutputPass());
function resize(){const w=stage.clientWidth,h=stage.clientHeight;if(!w||!h)return;const asp=w/h;const hh=Math.max(5.3,7.4/asp);cam.left=-hh*asp;cam.right=hh*asp;cam.top=hh;cam.bottom=-hh;cam.updateProjectionMatrix();stage.classList.toggle("compact",w<560);renderer.setSize(w,h,false);composer.setSize(w,h);bloom.setSize(w,h);tagsAlDia=false;despertar();}

const reduce=matchMedia("(prefers-reduced-motion: reduce)").matches,clock=new THREE.Clock();let lastScr=-1,ledRate=0,tagsAlDia=false;
// Se dibuja con ritmo: más rápido mientras alguien toca la sala, a un ritmo tranquilo si hay personas que se mueven, muy de
// vez en cuando si nadie se mueve, y nada si la sala no se ve. Con el movimiento reducido, sólo cuando algo cambia.
const FPS_TOCANDO=30,FPS_MOVIMIENTO=15,FPS_QUIETA=4,TOCANDO_MS=2000,SOMBRA_CADA=3,PANTALLAS_S=.4,SE_MUEVEN=new Set(["trabajando","prueba","coordina","firma","pregunta","espera"]);
let hastaTocando=0,enVista=true,timer=null,cuadros=0,apagada=false;
const ritmo=()=>reduce?0:performance.now()<hastaTocando?FPS_TOCANDO:T.chica?FPS_QUIETA:desks.some(d=>SE_MUEVEN.has(d.agent.estado))?FPS_MOVIMIENTO:FPS_QUIETA;
function programar(){clearTimeout(timer);timer=null;const f=ritmo();if(!f||!enVista||document.hidden)return;timer=setTimeout(()=>requestAnimationFrame(loop),1000/f)}
function despertar(){clearTimeout(timer);timer=setTimeout(()=>requestAnimationFrame(loop),0)}
function tocar(){hastaTocando=performance.now()+TOCANDO_MS;if(!timer)despertar()}
["pointerdown","pointermove"].forEach(ev=>renderer.domElement.addEventListener(ev,tocar,{passive:true}));
// La rueda sola mueve la página: se la saca de camino antes de que llegue a los controles de la cámara, sin frenarla. Para acercar:
// ⌘ o Ctrl más rueda (el pellizco del trackpad llega igual), el pellizco de Safari o los botones. Con dos dedos, los controles de siempre.
const avisoZoom=stage.querySelector(".avisoZoom"),zoomBox=stage.querySelector(".zoom");let avisoTimer=null,zoomBase=1;
avisoZoom.textContent=(/Mac|iPhone|iPad/.test(navigator.platform||"")?"⌘":"Ctrl")+" + rueda para acercar";
function acercar(f){const z=Math.min(controls.maxZoom,Math.max(controls.minZoom,cam.zoom*f));if(z===cam.zoom)return;cam.zoom=z;cam.updateProjectionMatrix();tagsAlDia=false;tocar();}
stage.addEventListener("wheel",e=>{if(e.target.closest(".panel3"))return;e.stopPropagation();if(e.ctrlKey||e.metaKey){e.preventDefault();avisoZoom.hidden=true;acercar(Math.exp(-e.deltaY*(Math.abs(e.deltaY)<50?.01:.002)));return;}
  avisoZoom.hidden=false;clearTimeout(avisoTimer);avisoTimer=setTimeout(()=>{avisoZoom.hidden=true;},1500);},{capture:true,passive:false});
stage.addEventListener("gesturestart",e=>{e.preventDefault();zoomBase=cam.zoom;});
stage.addEventListener("gesturechange",e=>{e.preventDefault();acercar(zoomBase*e.scale/cam.zoom);});
zoomBox.children[0].onclick=()=>acercar(1.25);zoomBox.children[1].onclick=()=>acercar(.8);zoomBox.hidden=false;
// Con una cámara ortogonal, el control avisa «change» en cada actualización aunque nada se mueva (da el zoom por cambiado):
// cuenta como toque sólo un cambio de verdad, con el mismo umbral del control. Si no, la sala nunca baja de su ritmo
const camVista={p:cam.position.clone(),q:cam.quaternion.clone(),z:cam.zoom};
function camaraCambio(){const c=camVista.p.distanceToSquared(cam.position)>1e-6||8*(1-camVista.q.dot(cam.quaternion))>1e-6||camVista.z!==cam.zoom;if(c){camVista.p.copy(cam.position);camVista.q.copy(cam.quaternion);camVista.z=cam.zoom}return c}
controls.addEventListener("change",()=>{if(!camaraCambio())return;tagsAlDia=false;tocar()});
const miraVista=new IntersectionObserver(es=>{enVista=es[es.length-1].isIntersecting;if(enVista)despertar()});miraVista.observe(stage);
document.addEventListener("visibilitychange",()=>{if(!document.hidden)despertar()});
function loop(){if(apagada||!enVista||document.hidden){timer=null;return}try{dibujar()}finally{programar()}}
function dibujar(){const t=reduce?2:clock.getElapsedTime();controls.update();
  desks.forEach(d=>animar(d,t));volar();if(t-lastScr>PANTALLAS_S||lastScr<0){desks.forEach(d=>drawScreen(d,t));lastScr=t}
  if(cuadros++%SOMBRA_CADA===0)renderer.shadowMap.needsUpdate=true;
  leds.forEach((m,i)=>m.visible=ledVisto(m,i,t));
  steam.forEach(s=>{const p=(t*.35+s.ph)%1;s.m.position.set(6.2+Math.sin(p*9+s.ph*6)*.05,1.35+p*.7,5.6);s.m.material.opacity=.35*(1-p);s.m.scale.setScalar(.6+p*1.2)});
  if(T.chica)renderer.render(scene,cam);else composer.render();if(!tagsAlDia){ubicarTags();tagsAlDia=true}}
const miraTamano=new ResizeObserver(()=>{if(!apagada){resize();despertar()}});miraTamano.observe(stage);resize();
loop();

// ---------- datos: los de /wip, una sesión por escritorio ----------
// los escritorios se rehacen sólo cuando cambia quiénes están; si no, se repintan en el lugar, sin mover la cámara
let quienes=null;
function poblar(){const ps=puestos(),ags=T.agents().slice(0,ps.length);
  desks.forEach(d=>{scene.remove(d.st);d.el.remove()});
  desks=ags.map((a,i)=>{const d=crearPuesto(a,i,ps[i]);nuevoTag(d);pintarTag(d);return d});lastScr=-1;quienes=ags.map(a=>a.nombre).join("\n");renderer.shadowMap.needsUpdate=true;tagsAlDia=false;despertar()}
function alDia(){const ags=desks.map(d=>d.agent);
  ledRate=ags.filter(a=>a.estado==="trabajando"||a.estado==="prueba").length*1.6;
  drawPanel();
  const meta=T.meta(),extra=meta&&meta.extra;pintarRacks(meta&&meta.maquina);pintarTurno(meta&&meta.turnoPesado);
  aviso(!ags.length?"No hay sesiones abiertas en esta máquina.":extra?"Y "+extra+" sesión(es) más: están en las tarjetas de abajo.":"")}
T.refresh=()=>{const ps=puestos(),ags=T.agents().slice(0,ps.length);
  if(ags.map(a=>a.nombre).join("\n")!==quienes)poblar();else{desks.forEach((d,i)=>{d.agent=ags[i];pintarTag(d)});lastScr=-1}
  tagsAlDia=false;despertar();alDia();lanzarSobres();
  if(sel){if(T.agents().some(a=>a.nombre===sel))abrir(sel,true);else{sel=null;panel.hidden=true}}
  else if(!panel.hidden&&panel.classList.contains("wide"))abrirTablero()};
T.abrir=n=>abrir(n);
T.apagar=()=>{apagada=true;PANELES.delete(cerrarPanel);clearTimeout(timer);timer=null;miraVista.disconnect();miraTamano.disconnect();controls.dispose();labelsEl.replaceChildren();panel.hidden=true;renderer.dispose();renderer.forceContextLoss();renderer.domElement.remove();T.refresh=null;};
// dónde está la cámara, para comprobar que una foto nueva no la mueve
T.camara=()=>cam.position.toArray().map(n=>+n.toFixed(3));
// qué muestra cada rack y dónde cae en la pantalla, para comprobarlo con el navegador
T.racks=()=>{const b=renderer.domElement.getBoundingClientRect();return racks.map(r=>{const v=r.g.position.clone();v.y=1.05;v.project(cam);return {tipo:r.tipo,pct:r.pct,encendidas:new Set(r.leds.filter(m=>m.userData.on).map(m=>m.userData.fila)).size,x:b.left+(v.x+1)/2*b.width,y:b.top+(1-v.y)/2*b.height}})};
return function(){resize();poblar();alDia();lanzarSobres()};
}
}).catch(e=>{console.error(e);T.sinTresD("Este navegador no pudo cargar la oficina en 3D; las tarjetas y la tabla tienen lo mismo.")})}
// la pestaña del sitio: lo que se decide sin tocar la pantalla
const TOPE_DE_SALAS=8,ESPERA_MIN_MS=2000,ESPERA_MAX_MS=60000;
// el sitio escribe cada 25 s aunque nada cambie: un minuto sin nada es una conexión que murió sin avisar
const SIN_NOVEDAD_MS=60000,REVISAR_CONEXION_MS=5000,AVISO_SIN_NOVEDAD="Hace más de un minuto que no llega nada del sitio: lo que ves puede estar atrasado. Vuelvo a conectar.";
function conexionMuerta(ultimoMs,ahoraMs){return ahoraMs-ultimoMs>=SIN_NOVEDAD_MS}
// la coordinadora que espera una firma sigue coordinando: la foto la marca por cómo trabaja
// el nombre de una oficina es el de su máquina, para la persona y para quien mantiene (quien mantiene ve además de quién es)
function nombreDeOficina(o){return (o&&o.id)||""}
// el texto de cada contador, con el verbo que concuerda con el número
const CONTADORES={sesiones:["sesión","sesiones"],trabajando:["trabajando","trabajando"],firma:["espera tu firma","esperan tu firma"],libres:["espera o está libre","esperan o libres"]};
function textoDeContador(n,clave){const c=CONTADORES[clave];return c?c[n===1?0:1]:""}
// sin conexión, lo que se ve es de antes del corte: nadie se cuenta disponible (null: no se sabe)
// espera tu firma la que tiene la mano levantada al dueño, como dice su tarjeta: una firma pendiente del registro la levanta
// aunque la sesión esté coordinando o esperando
// sin conexión, las tarjetas son las de antes del corte: el título lo dice, para que nadie las lea como de ahora
function tituloDeSesiones(quien,desde){return desde?"Las sesiones de "+quien+", como estaban a las "+desde+" (después, sin conexión)":"Las sesiones de "+quien}
function resumenDeOficina(foto,{sinConexion=false}={}){const a=(foto&&foto.agents)||[],pide=x=>x.mano==="dueno"||x.estado==="firma"||x.estado==="pregunta",n=l=>a.filter(x=>!pide(x)&&l.includes(x.estado)).length,c=a.find(x=>x.estado==="coordina"||x.comoTrabaja==="Coordinando");
  return {sesiones:a.length,trabajando:n(["trabajando","prueba"]),firma:a.filter(pide).length,esperanOLibres:sinConexion?null:n(["espera","esperando","parada","libre","inactiva"]),coordina:c?c.nombre:null}}
// qué hace la pestaña cuando se corta la conexión, según el código con que la cerró el sitio
function alCerrarLaConexion(codigo,intento){
  if(codigo===4401||codigo===4403)return {reintenta:false,esperaMs:0,texto:"Tu sesión venció o tu cuenta ya no está en la lista: volvé a entrar al sitio."};
  if(codigo===1008)return {reintenta:false,esperaMs:0,texto:"Tenés demasiadas ventanas abiertas en las oficinas: cerrá otra pestaña y recargá esta."};
  const esperaMs=Math.min(ESPERA_MAX_MS,ESPERA_MIN_MS*2**Math.min(intento,10));
  return {reintenta:true,esperaMs,texto:"Se cortó la conexión con el sitio. Lo que ves es lo último que llegó; vuelvo a intentar en "+Math.round(esperaMs/1000)+" s."}}
function oficinaDelHash(hash){const h=String(hash||"").replace(/^#/,"");if(!h)return null;try{return decodeURIComponent(h)}catch(e){return null}}
// la grande: la pedida, mientras su máquina esté. La que conecta tarde, o se va y vuelve, sigue pedida
function oficinaAMostrar(elegida,pedida,ids,llego){if(elegida&&ids.has(elegida))return elegida;if(pedida&&ids.has(pedida))return pedida;return llego?null:elegida}
function aplicarOficinas(mapa,m){const out=m.entera?new Map():mapa;(m.oficinas||[]).forEach(o=>out.set(o.id,o));(m.fuera||[]).forEach(id=>out.delete(id));return out}
// qué oficinas tienen sala en 3D: la elegida siempre; después las que piden firma; después las que trabajan; después el resto
function salasVivas(lista,elegida,tope){const peso=o=>{const r=resumenDeOficina(o.foto);return o.id===elegida?0:r.firma?1:r.trabajando?2:3};
  return new Set([...lista].map((o,i)=>[o,i]).sort((a,b)=>peso(a[0])-peso(b[0])||a[1]-b[1]).slice(0,tope).map(([o])=>o.id))}
// de dónde se pide la conversación de una sesión: a la oficina local con su token, o al sitio con la máquina; sin de
// dónde (la foto fija, la demo), null y no hay botón
function pedidoDeCharla(p){const s=encodeURIComponent(String(p&&p.nombre||""));
  if(p&&p.fuente==="local"&&p.token)return "conversacion?t="+encodeURIComponent(p.token)+"&s="+s;
  if(p&&p.fuente==="site"&&p.maquina)return "/offices/conversation?m="+encodeURIComponent(p.maquina)+"&s="+s;
  return null}
// los sobres de una oficina del sitio, de su foto
function sobresDeOficina(foto){return foto&&Array.isArray(foto.sobres)?foto.sobres:[]}
// qué se muestra según la respuesta del pedido de la conversación: un 404 es que todavía no está (no llegó, quedó afuera
// del tope o el sitio se reinició), no una falla
function charlaSegunRespuesta(status){return status===200?"datos":status===404?"vacia":"falla"}
// un 200 vale sólo con la forma de una conversación: un cuerpo vacío no se muestra como «no hay mensajes»
const CHARLA_CLAVES=["sinCoordinadora","sinConversacion","conCoordinadora","arranque","conVos","conSesiones"];
function charlaConForma(d){return Boolean(d)&&typeof d==="object"&&!Array.isArray(d)&&CHARLA_CLAVES.some(k=>Object.prototype.hasOwnProperty.call(d,k))}
// fin de lo que se decide sin tocar la pantalla
// la pestaña del sitio: el dibujo
function hhmmDe(ms){const d=new Date(ms);return String(d.getHours()).padStart(2,"0")+":"+String(d.getMinutes()).padStart(2,"0")}
// una sala nueva sale de la de la página, sin sus ids
function moldeDeSala(){const c=document.getElementById("stage").cloneNode(true);c.removeAttribute("id");c.querySelectorAll("[id]").forEach(e=>e.removeAttribute("id"));c.classList.toggle("solo-mouse",etiquetasGuardadas()==="mouse");return c}
// El tablero del equipo en Oficinas (historia 8.342): llega aparte, una vez, y se dibuja con las mismas tablas y el mismo
// kanban que la oficina local, en su propio bloque. Sin permiso para verlo llega vacío y el bloque se esconde
// arriba de las oficinas, el tablero es una línea: «Te toca: N · Hoy: … · Pendientes: …», y el bloque se abre al tocarla. Lo
// que te toca la destaca, sin abrirla: lo primero que se ve son las oficinas. Abierto o cerrado, vale hasta recargar
let tableroAbierto=false;
// cuántos trabajos hay en una tabla: los de cada tema, o la fila si no los nombra
const trabajosDe=t=>((t&&t.filas)||[]).reduce((n,r)=>n+((r.trabajos||[]).length||1),0);
function lineaTablero(V){const toca=(V.teToca||[]).length,ts=V.tablas;
  if(!ts)return{texto:"El tablero del equipo"+(V.linea?": "+V.linea:""),pide:toca>0};
  return{texto:"El tablero del equipo · Te toca: "+toca+" · Hoy: "+trabajosDe(ts.hoy)+" · Pendientes: "+trabajosDe(ts.pendientes),pide:toca>0}}
function pintarResumenTablero(V){const r=lineaTablero(V),b=document.getElementById("tableroResumen"),cuerpo=document.getElementById("tableroCuerpo");if(!b||!cuerpo)return;
  document.getElementById("tableroCompartido").classList.toggle("pide",r.pide);b.setAttribute("aria-expanded",String(tableroAbierto));
  b.replaceChildren(el("span",null,tableroAbierto?"▾":"▸"),document.createTextNode(r.texto));cuerpo.hidden=!tableroAbierto;
  b.onclick=()=>{tableroAbierto=!tableroAbierto;pintarResumenTablero(V)}}
function pintarTableroCompartido(V){const sec=document.getElementById("tableroCompartido");if(!sec)return;sec.hidden=!V;
  if(marcarTablero(V))renderTablas();if(!V)return;
  pintarResumenTablero(V);
  document.getElementById("tableroLinea").textContent=V.linea||"";
  const av=document.getElementById("tableroAviso"),aviso=(V.tocaAviso||[]).join(" · ");av.hidden=!aviso;av.textContent=aviso;
  const ul=document.getElementById("tableroToca"),toca=V.teToca||[];ul.replaceChildren();toca.forEach(t=>ul.appendChild(el("li",null,t)));if(!toca.length)ul.appendChild(el("li","nada","Nada por ahora en el tablero."));
  const datos=DATA;DATA={kanban:{columnas:V.columnas||[],anteriores:V.anteriores||[],medioCamino:[]},tablas:V.tablas||null,meta:{teToca:toca}};
  // las dos funciones dibujan en su lugar de siempre salvo que se les diga otro (`destino`), por el rato que dura esto
  renderTablas.destino="tableroTablas";renderBoard.destino="tableroKanban";
  try{renderTablas();renderBoard();}finally{DATA=datos;renderTablas.destino=renderBoard.destino=null;}}
function arrancarOficinas(){
  const $=id=>document.getElementById(id),sec=$("oficinas"),wrap=$("offices"),crews=$("crews"),back=$("back"),vacio=$("oficinasVacio"),avisoEl=$("oficinasAviso"),detalle=$("detalleOficina");
  let oficinas=new Map(),elegida=oficinaDelHash(location.hash),pedida=elegida,llego=false,cortada=false;const fichas=new Map();
  // lo de una sola oficina queda debajo de la elegida; la sala y las tarjetas de la página local no se usan
  sec.hidden=false;$("office").hidden=true;$("crew").closest("section").hidden=true;detalle.append($("resumen"),$("trabajo"),$("noRead"));sec.append($("foot"));wrap.before(document.querySelector(".interruptor"));
  document.querySelector("header h1").textContent=traducir("Oficinas del equipo");document.title=traducir("Oficinas del equipo")+" · "+traducir("Sitio de la organización");
  const decir=t=>{avisoEl.textContent=t||"";avisoEl.hidden=!t};
  // lo que repinta desde afuera de la conexión: si falla, se dice en la página, no sólo en la consola
  const seguro=f=>{try{f()}catch(e){console.error(e);decir("No pude dibujar la última novedad; muestro la anterior.")}};
  // cortada antes del primer mensaje y sin reintento: no hay nada cargando, y el aviso dice por qué
  function pintarVacio(){vacio.hidden=oficinas.size>0||(!llego&&cortada);document.querySelector(".interruptor").hidden=!oficinas.size;$("foot").hidden=!oficinas.size||![...oficinas.values()].some(o=>conPrometido(o.foto&&o.foto.agents));vacio.textContent=llego?"Todavía no hay oficinas para mostrarte: aparecen cuando una máquina confirmada a tu nombre se conecta.":"Cargando las oficinas…"}
  function ubicar(){const W=wrap.clientWidth,ancho=W>=900,G=18;
    // en el orden del sitio, el mismo con que se eligen las salas: no en el de llegada, que cambia con lo que la página vio antes
    const orden=[...new Set([...oficinas.keys(),...fichas.keys()])].filter(id=>fichas.has(id)),cards=orden.map(id=>fichas.get(id).card);
    orden.forEach(id=>crews.append(fichas.get(id).bloque));let H=0;
    const pos=(c,x,y,w,h,mini)=>{Object.assign(c.style,{left:x+"px",top:y+"px",width:w+"px",height:h+"px"});c.classList.toggle("mini",mini);c.classList.toggle("on",c.dataset.id===elegida)};
    const big=elegida&&fichas.has(elegida)?fichas.get(elegida).card:null,otras=cards.filter(c=>c!==big);
    if(!big){if(ancho){const w=(W-G)/2,h=Math.round(Math.min(w*.72,innerHeight*.7));cards.forEach((c,i)=>pos(c,(i%2)*(w+G),Math.floor(i/2)*(h+G),w,h,false));H=Math.ceil(cards.length/2)*(h+G)-G}
      else{const h=Math.round(W*.85);cards.forEach((c,i)=>pos(c,0,i*(h+G),W,h,false));H=cards.length*(h+G)-G}}
    // la grande no crece con las demás: las que no entran al costado siguen en filas debajo de ella
    else if(ancho){const tw=Math.round(Math.min(320,W*.22)),th=Math.round(tw*.82),alto=Math.round(Math.max(520,innerHeight-150)),alCostado=Math.max(1,Math.floor((alto+G)/(th+G))),porFila=Math.max(1,Math.floor((W+G)/(tw+G)));
      pos(big,0,0,W-tw-G,alto,false);otras.forEach((c,i)=>{if(i<alCostado)pos(c,W-tw,i*(th+G),tw,th,true);else{const j=i-alCostado;pos(c,(j%porFila)*(tw+G),alto+G+Math.floor(j/porFila)*(th+G),tw,th,true)}});
      const resto=Math.max(0,otras.length-alCostado);H=alto+(resto?G+Math.ceil(resto/porFila)*(th+G)-G:0)}
    else{const th=150,tw=(W-G)/2,alto=Math.ceil(otras.length/2)*(th+G);otras.forEach((c,i)=>pos(c,(i%2)*(tw+G),Math.floor(i/2)*(th+G),tw,th,true));H=alto+Math.round(W*1.05);pos(big,0,alto,W,H-alto,false)}
    wrap.style.height=Math.max(H,0)+"px";back.hidden=!big;
    fichas.forEach((f,id)=>{f.bloque.hidden=!!big&&id!==elegida})}
  function fichaDe(o){let f=fichas.get(o.id);if(f)return f;
    const card=el("section","oficina");card.dataset.id=o.id;
    const head=el("div","ohead"),h=el("h2"),stats=el("div","stats");head.append(h,stats);
    const stage=moldeDeSala(),sinSala=el("p","sinSala","Tocala para ver su sala.");stage.append(sinSala);
    const cover=el("button","cover");cover.type="button";cover.onclick=()=>seguro(()=>foco(o.id));
    card.append(head,stage,cover);wrap.append(card);
    const bloque=el("div","crewblock"),titulo=el("h2"),crew=el("div","crew");bloque.dataset.id=o.id;bloque.append(titulo,crew);crews.append(bloque);
    f={card,h,stats,stage,sinSala,cover,bloque,titulo,crew,T:null};fichas.set(o.id,f);return f;}
  // el reloj corre antes del resumen: una sesión que pasó a inactiva se cuenta igual que la dice su tarjeta
  function pintarOficina(o){const lista=(o.foto&&o.foto.agents)||[];relojTick(lista,Date.now(),o.foto&&o.foto.meta);
    const f=fichaDe(o),r=resumenDeOficina(o.foto,{sinConexion:!!(o.reconectando||o.sinConexionDesde)}),quien=nombreDeOficina(o);
    f.h.replaceChildren(document.createTextNode(quien));if(o.person)f.h.append(el("small",null,o.person));
    // el número y su texto, separados por un espacio (que no se pegue «1esperan»)
    const chip=(n,clave,c)=>{const s=el("span","stat"+(c&&n?" "+c:""));s.append(el("b",null,String(n))," ",document.createTextNode(textoDeContador(n,clave)));return s};
    f.stats.replaceChildren(chip(r.sesiones,"sesiones"),chip(r.trabajando,"trabajando"),chip(r.firma,"firma","firma"),...(r.esperanOLibres===null?[]:[chip(r.esperanOLibres,"libres")]));
    if(r.coordina){const s=el("span","stat");s.append("coordina ",el("b",null,r.coordina));f.stats.append(s)}
    // el sitio se reinició y esta máquina estaba: todavía no volvió a conectarse (no desapareció)
    if(o.reconectando)f.stats.append(el("span","stat apagada","reconectando: el sitio se reinició"));
    else if(o.sinConexionDesde)f.stats.append(el("span","stat apagada","sin conexión desde "+hhmmDe(o.sinConexionDesde)));
    // conectada pero sin foto nueva: lo que se ve es de esa hora, no de ahora
    else if(o.fotoDesde)f.stats.append(el("span","stat firma","foto de las "+hhmmDe(o.fotoDesde)+": no llegan fotos nuevas"));
    if(o.foto&&o.foto.meta&&o.foto.meta.recorte)f.stats.append(el("span","stat",o.foto.meta.recorte));
    (o.marcas||[]).forEach(m=>f.stats.append(el("span","stat firma",m==="clave_copiada"?"posible clave copiada":m==="mas_nueva"?"más nueva que el sitio":m)));
    f.cover.setAttribute("aria-label","Agrandar la oficina de "+quien);f.stage.setAttribute("aria-label","La oficina de "+quien);f.titulo.textContent=tituloDeSesiones(quien,o.sinConexionDesde?hhmmDe(o.sinConexionDesde):null);f.bloque.classList.toggle("sin-conexion",!!o.sinConexionDesde);
    // la ficha lee de DATA lo que no es de la persona (sus tokens): mientras se pintan, DATA es la foto de esta oficina
    // tocar una tarjeta abre su ventana con esa misma foto: la conversación se pide a esta máquina
    const antes=fuenteCharla,datos=DATA;fuenteCharla={fuente:"site",maquina:o.id};DATA=o.foto||{};
    try{pintarTarjetas(f.crew,lista,(a,k)=>{const antes=fuenteCharla,datos=DATA;fuenteCharla={fuente:"site",maquina:o.id};DATA=o.foto||{};try{abrirSesion(a,k)}finally{fuenteCharla=antes;DATA=datos}});renderCerradas(cerradasJunto(f.crew),DATA.cerradas||[])}finally{fuenteCharla=antes;DATA=datos}}
  // las salas en 3D: hasta el tope, cada una con sus datos. Primero se apagan las que sobran, y sus lugares quedan libres
  function ponerSalas(cambiadas){const vivas=salasVivas(oficinas.values(),elegida,TOPE_DE_SALAS);
    fichas.forEach((f,id)=>{f.sinSala.hidden=vivas.has(id);if(f.T&&!vivas.has(id))apagarSala(f)});
    fichas.forEach((f,id)=>{if(!vivas.has(id))return;if(!f.T){crearSala(f,id);return}
      f.T.chica=id!==elegida;if(f.T.refresh&&(!cambiadas||cambiadas.has(id)))f.T.refresh()})}
  function apagarSala(f){f.T.cancelada=true;if(f.T.apagar)f.T.apagar();f.T=null}
  function crearSala(f,id){const foto=()=>(oficinas.get(id)||{}).foto||{};
    // los avioncitos de esa oficina vuelan en su sala, y la ficha de una persona pide su conversación a esa máquina
    const conLaMaquina=g=>(...x)=>{const antes=fuenteCharla,datos=DATA;fuenteCharla={fuente:"site",maquina:id};DATA=foto();try{return g(...x)}finally{fuenteCharla=antes;DATA=datos}};
    f.T={...window.tablero,agents:()=>foto().agents||[],items:()=>[],kanban:()=>foto().kanban||null,meta:()=>foto().meta||null,site:()=>null,sobres:()=>sobresDeOficina(foto()),live:()=>null,pintarFicha:conLaMaquina(window.tablero.pintarFicha),chica:id!==elegida,sinTresD:t=>{f.sinSala.textContent=t;f.sinSala.hidden=false}};
    armarSala(f.stage,f.T)}
  function pintarDetalle(){const o=elegida&&oficinas.get(elegida);detalle.hidden=!o;if(!o)return;maquinaDelDetalle=o.id;setData(o.foto);relojTick(agents,Date.now(),meta);renderTop()}
  function foco(id){const antes=elegida;elegida=id;pedida=id;history.replaceState(null,"",id?"#"+encodeURIComponent(id):location.pathname);pintarDetalle();ponerSalas(new Set([antes,id]));ubicar();pintarVacio()}
  function pintarTodo(cambiadas){fichas.forEach((f,id)=>{if(oficinas.has(id))return;if(f.T)apagarSala(f);f.card.remove();f.bloque.remove();fichas.delete(id)});
    oficinas.forEach((o,id)=>{if(!cambiadas||cambiadas.has(id))pintarOficina(o)});
    const antes=elegida;elegida=oficinaAMostrar(elegida,pedida,new Set(oficinas.keys()),llego);
    // la que pasa a grande o deja de serlo cambia de sala: se repinta aunque su foto no haya cambiado
    if(cambiadas&&antes!==elegida)cambiadas=new Set([...cambiadas,antes,elegida]);
    pintarDetalle();ponerSalas(cambiadas);ubicar();pintarVacio()}
  back.onclick=()=>seguro(()=>foco(null));new ResizeObserver(ubicar).observe(wrap);addEventListener("resize",ubicar);
  addEventListener("hashchange",()=>{const id=oficinaDelHash(location.hash);if(id!==elegida)seguro(()=>foco(id))});
  setInterval(()=>seguro(()=>pintarTodo(null)),60000);
  function recibir(m){if(m&&m.type==="tablero"){pintarTableroCompartido(m.tablero);return}if(!m||m.type!=="oficinas")return;oficinas=aplicarOficinas(oficinas,m);llego=true;pintarTodo(m.entera?null:new Set((m.oficinas||[]).map(o=>o.id)));requestAnimationFrame(()=>wrap.classList.add("anim"))}
  pintarVacio();
  // en la demo, un pedido común; en el sitio, la conexión. La página nunca le manda nada
  if(SOURCE==="demo"){fetch("/offices/demo.json",{credentials:"same-origin"}).then(r=>{if(!r.ok)throw new Error(String(r.status));return r.json()}).then(recibir).catch(e=>{console.error(e);cortada=true;pintarVacio();decir("No pude traer las oficinas de ejemplo.")});return;}
  let intento=0;
  // la conexión que se murió sin avisar no dispara onclose: se suelta y se abre otra, que trae la lista entera
  let ultimo=Date.now(),viva=null;
  setInterval(()=>{if(!viva||!conexionMuerta(ultimo,Date.now()))return;const muerta=viva;viva=null;muerta.onmessage=muerta.onclose=null;try{muerta.close()}catch(e){}decir(AVISO_SIN_NOVEDAD);conectar()},REVISAR_CONEXION_MS);
  function conectar(){const ws=new WebSocket((location.protocol==="https:"?"wss://":"ws://")+location.host+"/live/offices");viva=ws;ultimo=Date.now();
    ws.onmessage=ev=>{ultimo=Date.now();let m;try{m=JSON.parse(ev.data)}catch(e){console.error(e);decir("No pude dibujar la última novedad; muestro la anterior.");return}
      if(m&&m.type==="latido"){if(traducir(avisoEl.textContent)===traducir(AVISO_SIN_NOVEDAD))decir("");return}
      intento=0;decir("");try{recibir(m)}catch(e){console.error(e);decir("No pude dibujar la última novedad; muestro la anterior.")}};
    ws.onclose=ev=>{if(viva===ws)viva=null;const r=alCerrarLaConexion(ev.code,intento);decir(r.texto);if(!r.reintenta){cortada=true;pintarVacio();return}intento+=1;setTimeout(conectar,r.esperaMs)}}
  conectar();}
// fin de la pestaña del sitio
if(CON_OFICINAS)arrancarOficinas();else armarSala(document.getElementById("stage"),window.tablero);
