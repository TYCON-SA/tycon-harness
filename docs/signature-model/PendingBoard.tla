---------------------------- MODULE PendingBoard ----------------------------
(***************************************************************************)
(* El tablero de pendientes con dos maquinas y el sitio                    *)
(* (scripts/tools/pending.js, scripts/lib/pending/site-connector.js,       *)
(* scripts/tools/office/board.js y board-remote.js; del lado del sitio,    *)
(* scripts/site/shared-board.js con las reglas de board-core.js).          *)
(*                                                                         *)
(*   El sitio es el unico tablero. Atiende un cambio por vez (enFila) y da *)
(*   el numero T-n con su contador, que nunca baja (board-core numberRows, *)
(*   y rowProblems rechaza un numero repetido). Un cambio de una fila      *)
(*   lleva "visto", lo que leyo el comando antes de decidir: su estado y   *)
(*   los campos que va a escribir (site-connector vistoDe). Si la fila ya  *)
(*   no esta asi, el sitio contesta choque y no escribe. Un cambio lleva   *)
(*   su id de pedido: uno repetido devuelve la respuesta guardada y no se  *)
(*   aplica dos veces (atender). Un alta de una clave que ya tiene una     *)
(*   ficha abierta devuelve esa (shared-board, clavePendiente).            *)
(*                                                                         *)
(*   Tomar, soltar, anotar y cerrar van sin cola (sinCola): sin red no     *)
(*   escriben y lo dicen. Despues de escribir, o de fallar, vuelven a leer *)
(*   el sitio y contestan con esa relectura: el sitio pudo aplicar y       *)
(*   cortarse la respuesta. Solo crear va a la cola de la maquina          *)
(*   (board-remote encolar), que sale en orden antes de cualquier comando  *)
(*   con red (drain) y con el reloj de la oficina.                         *)
(*                                                                         *)
(* Al dia con main del 24/12: los arreglos A, B y C del modelo del 17/12   *)
(* son el codigo (a7a59fa76) y salieron como constantes.                   *)
(*                                                                         *)
(* El modelo tiene una sola ficha (T-1) para tomar, soltar, anotar y       *)
(* cerrar, y una clave K que las dos maquinas pueden dar de alta. Cada     *)
(* maquina corre un comando por vez: es una sesion. La escritura del hijo  *)
(* y su relectura son un solo paso.                                        *)
(***************************************************************************)
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS Machines,         \* las maquinas, cada una con una sesion que corre pending.js
          MaxOps,           \* cuantos comandos corre cada maquina
          MaxDowns          \* cuantas veces se corta la red, entre las dos maquinas

VARIABLES site,        \* site[i]: la fila T-i del sitio: [k clave, e estado, q quien, n notas, by el alta que la creo]
          ultimo,      \* el ultimo T-n que dio el sitio
          applied,     \* los ids de pedido de las altas que el sitio ya aplico (meta.pedidos)
          net,         \* net[m]: "up" | "down"
          downs,       \* cuantas veces se corto la red
          copy,        \* copy[m]: la copia del sitio en la maquina (tablero-sitio.json): T-1 y si K esta abierta
          queue,       \* queue[m]: las altas en la cola (tablero-cola.jsonl), cada una con su id de pedido
          pc,          \* en que paso del comando esta cada maquina
          seenE, seenQ, seenN,  \* lo que leyo el comando antes de decidir (visto)
          wrote,       \* el hijo escribio (escrita)
          ops,         \* comandos terminados
          triedNote,   \* cada maquina anota una vez (su nota es su nombre)
          triedCreate, \* cada maquina da de alta la clave K una vez
          owns,        \* owns[m]: a la sesion le dijeron "es tuya" y no la solto
          toldClosed,  \* toldClosed[m]: a la sesion le dijeron "cerrado"
          warnedClose, \* warnedClose[m]: le dijeron que no cerro, o que no sabe
          toldNote,    \* toldNote[m]: le dijeron "nota sumada"
          noteClosed,  \* noteClosed[m]: su nota entro sobre la ficha ya cerrada
          wasClosed    \* T-1 estuvo cerrada en el sitio alguna vez

vars == <<site, ultimo, applied, net, downs, copy, queue, pc, seenE, seenQ, seenN, wrote, ops,
          triedNote, triedCreate, owns, toldClosed, warnedClose, toldNote, noteClosed, wasClosed>>

Ids == 1..4
Nadie == "nadie"
Absent == [k |-> "ninguna", e |-> "ausente", q |-> Nadie, n |-> {}, by |-> <<"nadie", 0>>]
Ficha0 == [k |-> "k0", e |-> "libre", q |-> Nadie, n |-> {}, by |-> <<"inicial", 0>>]
SiteInit == [i \in Ids |-> IF i = 1 THEN Ficha0 ELSE Absent]
Pcs == {"idle", "take2", "take3", "rel2", "rel3", "note2", "note3", "close2", "create2"}

\* abierta: comoPendiente la lista (estado distinto de hecho); "libre" es sin-empezar
Open(r) == r.e \in {"libre", "curso"}
\* el id de pedido del comando en curso
Ped(m) == <<m, ops[m] + 1>>
OpenK(s) == {i \in Ids : s[i].k = "K" /\ Open(s[i])}
\* lo que la maquina guarda de una lectura del sitio y despues usa: la ficha T-1 y si la clave K esta abierta
Snap(s) == [r1 |-> s[1], k |-> OpenK(s) # {}]
\* lo que lee una lectura fresca: el sitio con red; sin red, la copia (abiertos sigue con sharedMode)
Fresh(m) == IF net[m] = "up" THEN Snap(site) ELSE copy[m]
\* con red, decidir manda la cola antes de leer (drain): un comando con red no lee con la cola sin mandar
CanRead(m) == net[m] = "up" => queue[m] = <<>>

\* el alta en el sitio (shared-board comandos.add -> board-core changes.add y numberRows): T-(ultimo+1). Si la clave
\* ya esta abierta, devuelve esa y no suma otra
AddSite(s, u, p) == IF OpenK(s) # {} THEN s
                    ELSE [s EXCEPT ![u + 1] = [k |-> "K", e |-> "libre", q |-> Nadie, n |-> {}, by |-> p]]
AddUlt(s, u) == IF OpenK(s) # {} THEN u ELSE u + 1

TypeOK ==
  /\ ultimo \in 1..4
  /\ \A i \in Ids : site[i].e \in {"libre", "curso", "hecho", "ausente"}
  /\ \A m \in Machines : /\ pc[m] \in Pcs /\ ops[m] \in 0..MaxOps /\ net[m] \in {"up", "down"}
                         /\ Len(queue[m]) <= MaxOps

Init ==
  /\ site = SiteInit /\ ultimo = 1 /\ applied = {}
  /\ net = [m \in Machines |-> "up"] /\ downs = 0
  /\ copy = [m \in Machines |-> Snap(SiteInit)] /\ queue = [m \in Machines |-> <<>>]
  /\ pc = [m \in Machines |-> "idle"]
  /\ seenE = [m \in Machines |-> "libre"] /\ seenQ = [m \in Machines |-> Nadie] /\ seenN = [m \in Machines |-> {}]
  /\ wrote = [m \in Machines |-> FALSE] /\ ops = [m \in Machines |-> 0]
  /\ triedNote = [m \in Machines |-> FALSE] /\ triedCreate = [m \in Machines |-> FALSE]
  /\ owns = [m \in Machines |-> FALSE] /\ toldClosed = [m \in Machines |-> FALSE]
  /\ warnedClose = [m \in Machines |-> FALSE] /\ toldNote = [m \in Machines |-> FALSE]
  /\ noteClosed = [m \in Machines |-> FALSE] /\ wasClosed = FALSE

\* el comando termina: la sesion vuelve a estar libre
End(m) ==
  /\ pc' = [pc EXCEPT ![m] = "idle"] /\ ops' = [ops EXCEPT ![m] = @ + 1]
  /\ seenE' = [seenE EXCEPT ![m] = "libre"] /\ seenQ' = [seenQ EXCEPT ![m] = Nadie]
  /\ seenN' = [seenN EXCEPT ![m] = {}] /\ wrote' = [wrote EXCEPT ![m] = FALSE]

ReadInto(m) == copy' = [copy EXCEPT ![m] = Fresh(m)]

-----------------------------------------------------------------------------
\* la red de una maquina se corta y vuelve
NetDown(m) ==
  /\ net[m] = "up" /\ downs < MaxDowns
  /\ net' = [net EXCEPT ![m] = "down"] /\ downs' = downs + 1
  /\ UNCHANGED <<site, ultimo, applied, copy, queue, pc, seenE, seenQ, seenN, wrote, ops, triedNote, triedCreate,
                 owns, toldClosed, warnedClose, toldNote, noteClosed>>

NetUp(m) ==
  /\ net[m] = "down" /\ net' = [net EXCEPT ![m] = "up"]
  /\ UNCHANGED <<site, ultimo, applied, downs, copy, queue, pc, seenE, seenQ, seenN, wrote, ops, triedNote, triedCreate,
                 owns, toldClosed, warnedClose, toldNote, noteClosed>>

-----------------------------------------------------------------------------
\* site-connector tomar, primera lectura (leer -> abiertos fresco). Cerrada: no_encontrado. De otra: ocupada.
\* La propia en curso: "ya lo era". Si no, sigue con lo que vio
TakeStart(m) ==
  /\ pc[m] = "idle" /\ ops[m] < MaxOps /\ ~owns[m] /\ CanRead(m)
  /\ ReadInto(m)
  /\ LET c == Fresh(m).r1 IN
       IF Open(c) /\ c.q = m /\ c.e = "curso"
         THEN /\ owns' = [owns EXCEPT ![m] = TRUE] /\ End(m)
       ELSE IF ~Open(c) \/ c.q # Nadie
         THEN /\ End(m) /\ UNCHANGED owns
       ELSE /\ pc' = [pc EXCEPT ![m] = "take2"]
            /\ seenE' = [seenE EXCEPT ![m] = c.e] /\ seenQ' = [seenQ EXCEPT ![m] = c.q]
            /\ UNCHANGED <<ops, seenN, wrote, owns>>
  /\ UNCHANGED <<site, ultimo, applied, net, downs, queue, triedNote, triedCreate, toldClosed, warnedClose, toldNote, noteClosed>>

\* el hijo de B.set sin cola (board-remote compartido + escribirUno): sin red no escribe. Con red manda lo que vio el
\* comando (visto: estado y quien); el sitio aplica si la fila sigue asi
WriteQE(m, from, to, newE, newQ) ==
  /\ pc[m] = from
  /\ IF net[m] = "down"
       THEN /\ wrote' = [wrote EXCEPT ![m] = FALSE] /\ UNCHANGED <<site, copy>>
       ELSE LET r == site[1]
                ok == r.e # "ausente" /\ r.e = seenE[m] /\ r.q = seenQ[m]
                s2 == IF ok THEN [site EXCEPT ![1].e = newE, ![1].q = newQ] ELSE site
            IN /\ site' = s2 /\ copy' = [copy EXCEPT ![m] = Snap(s2)] /\ wrote' = [wrote EXCEPT ![m] = ok]
  /\ pc' = [pc EXCEPT ![m] = to]
  /\ UNCHANGED <<ultimo, applied, net, downs, queue, seenE, seenQ, seenN, ops, triedNote, triedCreate,
                 owns, toldClosed, warnedClose, toldNote, noteClosed>>

\* tomar escribe quien=<sesion> y estado=curso
TakeWrite(m) == WriteQE(m, "take2", "take3", "curso", m)

\* tomar vuelve a leer: es suya si la relectura la da abierta y con su nombre (y escribio, o no era suya)
TakeConfirm(m) ==
  /\ pc[m] = "take3" /\ CanRead(m)
  /\ ReadInto(m)
  /\ LET c == Fresh(m).r1 IN owns' = [owns EXCEPT ![m] = Open(c) /\ c.q = m /\ (wrote[m] \/ seenQ[m] # m)]
  /\ End(m)
  /\ UNCHANGED <<site, ultimo, applied, net, downs, queue, triedNote, triedCreate, toldClosed, warnedClose, toldNote, noteClosed>>

-----------------------------------------------------------------------------
\* site-connector soltar, por la sesion que la tiene: desde que pide soltarla, deja de reclamarla. Cerrada, libre o
\* de otra: se lo dice
RelStart(m) ==
  /\ pc[m] = "idle" /\ ops[m] < MaxOps /\ owns[m] /\ CanRead(m)
  /\ ReadInto(m)
  /\ owns' = [owns EXCEPT ![m] = FALSE]
  /\ LET c == Fresh(m).r1 IN
       IF Open(c) /\ c.q = m
         THEN /\ pc' = [pc EXCEPT ![m] = "rel2"]
              /\ seenE' = [seenE EXCEPT ![m] = c.e] /\ seenQ' = [seenQ EXCEPT ![m] = c.q]
              /\ UNCHANGED <<ops, seenN, wrote>>
         ELSE End(m)
  /\ UNCHANGED <<site, ultimo, applied, net, downs, queue, triedNote, triedCreate, toldClosed, warnedClose, toldNote, noteClosed>>

\* soltar escribe quien= y estado=sin-empezar
RelWrite(m) == WriteQE(m, "rel2", "rel3", "libre", Nadie)

\* soltar vuelve a leer: si la relectura todavia la da con su nombre, oye que no la solto y sigue siendo suya
RelConfirm(m) ==
  /\ pc[m] = "rel3" /\ CanRead(m)
  /\ ReadInto(m)
  /\ LET c == Fresh(m).r1 IN owns' = [owns EXCEPT ![m] = Open(c) /\ c.q = m]
  /\ End(m)
  /\ UNCHANGED <<site, ultimo, applied, net, downs, queue, triedNote, triedCreate, toldClosed, warnedClose, toldNote, noteClosed>>

-----------------------------------------------------------------------------
\* site-connector anotar, primera lectura: abierta, o no_encontrado. La nota nueva se arma con la que leyo (notaNueva)
NoteStart(m) ==
  /\ pc[m] = "idle" /\ ops[m] < MaxOps /\ ~triedNote[m] /\ CanRead(m)
  /\ ReadInto(m) /\ triedNote' = [triedNote EXCEPT ![m] = TRUE]
  /\ LET c == Fresh(m).r1 IN
       IF Open(c)
         THEN /\ pc' = [pc EXCEPT ![m] = "note2"]
              /\ seenN' = [seenN EXCEPT ![m] = c.n] /\ seenE' = [seenE EXCEPT ![m] = c.e]
              /\ UNCHANGED <<ops, seenQ, wrote>>
         ELSE End(m)
  /\ UNCHANGED <<site, ultimo, applied, net, downs, queue, triedCreate, owns, toldClosed, warnedClose, toldNote, noteClosed>>

\* el hijo de B.set nota=... sin cola, con la nota y el estado que se leyeron. Sin red, o con choque: "el tablero no la
\* anoto" y la guarda en el historial (avisado)
NoteWrite(m) ==
  /\ pc[m] = "note2"
  /\ IF net[m] = "down"
       THEN /\ End(m) /\ UNCHANGED <<site, copy, noteClosed>>
       ELSE LET r == site[1]
                ok == r.e # "ausente" /\ r.n = seenN[m] /\ r.e = seenE[m]
                s2 == IF ok THEN [site EXCEPT ![1].n = seenN[m] \cup {m}] ELSE site
            IN /\ site' = s2 /\ copy' = [copy EXCEPT ![m] = Snap(s2)]
               /\ IF ok
                    THEN /\ noteClosed' = [noteClosed EXCEPT ![m] = (r.e = "hecho")]
                         /\ pc' = [pc EXCEPT ![m] = "note3"]
                         /\ UNCHANGED <<ops, seenE, seenQ, seenN, wrote>>
                    ELSE /\ End(m) /\ UNCHANGED noteClosed
  /\ UNCHANGED <<ultimo, applied, net, downs, queue, triedNote, triedCreate, owns, toldClosed, warnedClose, toldNote>>

\* anotar vuelve a leer la fila (filaDe: abierta o cerrada): si la nota es la que dejo, "nota sumada"
NoteConfirm(m) ==
  /\ pc[m] = "note3" /\ CanRead(m)
  /\ ReadInto(m)
  /\ toldNote' = [toldNote EXCEPT ![m] = (Fresh(m).r1.n = seenN[m] \cup {m})]
  /\ End(m)
  /\ UNCHANGED <<site, ultimo, applied, net, downs, queue, triedNote, triedCreate, owns, toldClosed, warnedClose, noteClosed>>

-----------------------------------------------------------------------------
\* site-connector cerrar (outcome hecho), primera lectura: abierta, o no_encontrado ("ya esta cerrado")
CloseStart(m) ==
  /\ pc[m] = "idle" /\ ops[m] < MaxOps /\ CanRead(m)
  /\ ReadInto(m)
  /\ IF Open(Fresh(m).r1)
       THEN /\ pc' = [pc EXCEPT ![m] = "close2"] /\ seenE' = [seenE EXCEPT ![m] = Fresh(m).r1.e]
            /\ UNCHANGED <<ops, seenQ, seenN, wrote>>
       ELSE End(m)
  /\ UNCHANGED <<site, ultimo, applied, net, downs, queue, triedNote, triedCreate, owns, toldClosed, warnedClose, toldNote, noteClosed>>

\* el hijo de B.close sin cola, con el estado que se leyo: el sitio cierra si la fila sigue asi. Haya escrito o no,
\* cerrar vuelve a leer: "cerrado" si la ficha esta cerrada en el sitio (tambien si la cerro otra sesion, o si la
\* respuesta se corto); si no, que no la cerro
CloseSend(m) ==
  /\ pc[m] = "close2" /\ net[m] = "up"
  /\ LET r == site[1]
         s2 == IF r.e = seenE[m] THEN [site EXCEPT ![1].e = "hecho"] ELSE site
     IN /\ site' = s2 /\ copy' = [copy EXCEPT ![m] = Snap(s2)]
        /\ IF s2[1].e = "hecho"
             THEN toldClosed' = [toldClosed EXCEPT ![m] = TRUE] /\ UNCHANGED warnedClose
             ELSE warnedClose' = [warnedClose EXCEPT ![m] = TRUE] /\ UNCHANGED toldClosed
  /\ End(m)
  /\ UNCHANGED <<ultimo, applied, net, downs, queue, triedNote, triedCreate, owns, toldNote, noteClosed>>

\* sin red: no se cierra, y lo dice
CloseOffline(m) ==
  /\ pc[m] = "close2" /\ net[m] = "down"
  /\ warnedClose' = [warnedClose EXCEPT ![m] = TRUE]
  /\ End(m)
  /\ UNCHANGED <<site, ultimo, applied, net, downs, copy, queue, triedNote, triedCreate, owns, toldClosed, toldNote, noteClosed>>

-----------------------------------------------------------------------------
\* site-connector crear, primera lectura (abiertos fresco, todas): con la clave abierta devuelve esa
CreateStart(m) ==
  /\ pc[m] = "idle" /\ ops[m] < MaxOps /\ ~triedCreate[m] /\ CanRead(m)
  /\ ReadInto(m) /\ triedCreate' = [triedCreate EXCEPT ![m] = TRUE]
  /\ IF Fresh(m).k
       THEN End(m)
       ELSE /\ pc' = [pc EXCEPT ![m] = "create2"] /\ UNCHANGED <<ops, seenE, seenQ, seenN, wrote>>
  /\ UNCHANGED <<site, ultimo, applied, net, downs, queue, triedNote, owns, toldClosed, warnedClose, toldNote, noteClosed>>

\* el hijo de B.add con red: el sitio da el T-n. Con la respuesta cortada va a la cola con el mismo id de pedido,
\* y crear contesta el pendiente-n provisorio (o el T-n, si la cola ya salio)
CreateSend(m) ==
  /\ pc[m] = "create2" /\ net[m] = "up" /\ queue[m] = <<>> /\ ultimo < 4
  /\ \E cut \in BOOLEAN :
       /\ site' = AddSite(site, ultimo, Ped(m)) /\ ultimo' = AddUlt(site, ultimo) /\ applied' = applied \cup {Ped(m)}
       /\ IF ~cut
            THEN /\ copy' = [copy EXCEPT ![m] = Snap(AddSite(site, ultimo, Ped(m)))] /\ UNCHANGED queue
            ELSE /\ copy' = [copy EXCEPT ![m] = Snap(site)]
                 /\ queue' = [queue EXCEPT ![m] = Append(@, Ped(m))]
  /\ End(m)
  /\ UNCHANGED <<net, downs, triedNote, triedCreate, owns, toldClosed, warnedClose, toldNote, noteClosed>>

\* el hijo de B.add sin red: a la cola como pendiente-n
CreateOffline(m) ==
  /\ pc[m] = "create2" /\ net[m] = "down"
  /\ queue' = [queue EXCEPT ![m] = Append(@, Ped(m))]
  /\ End(m)
  /\ UNCHANGED <<site, ultimo, applied, net, downs, copy, triedNote, triedCreate, owns, toldClosed, warnedClose, toldNote, noteClosed>>

-----------------------------------------------------------------------------
\* board-remote drain: la primera alta de la cola sale. Un pedido ya aplicado devuelve su respuesta y sale. Lo corre
\* el reloj de la oficina o cualquier comando con red
Drain(m) ==
  /\ net[m] = "up" /\ queue[m] # <<>>
  /\ LET p == Head(queue[m])
         s2 == IF p \in applied THEN site ELSE AddSite(site, ultimo, p)
     IN /\ p \notin applied => ultimo < 4
        /\ site' = s2
        /\ ultimo' = IF p \in applied THEN ultimo ELSE AddUlt(site, ultimo)
        /\ applied' = applied \cup {p}
        /\ queue' = [queue EXCEPT ![m] = Tail(@)]
        /\ copy' = [copy EXCEPT ![m] = Snap(s2)]
  /\ UNCHANGED <<net, downs, pc, seenE, seenQ, seenN, wrote, ops, triedNote, triedCreate,
                 owns, toldClosed, warnedClose, toldNote, noteClosed>>

-----------------------------------------------------------------------------
Acts(m) ==
  \/ TakeStart(m) \/ TakeWrite(m) \/ TakeConfirm(m)
  \/ RelStart(m) \/ RelWrite(m) \/ RelConfirm(m)
  \/ NoteStart(m) \/ NoteWrite(m) \/ NoteConfirm(m)
  \/ CloseStart(m) \/ CloseSend(m) \/ CloseOffline(m)
  \/ CreateStart(m) \/ CreateSend(m) \/ CreateOffline(m)
  \/ Drain(m) \/ NetDown(m) \/ NetUp(m)

\* la marca de que T-1 estuvo cerrada acompana a cada paso
Mark == wasClosed' = (wasClosed \/ site'[1].e = "hecho")

Next == (\E m \in Machines : Acts(m)) /\ Mark

Spec == Init /\ [][Next]_vars

\* Lo que una maquina hace sola: seguir el comando que empezo, recuperar la red, mandar la cola
Progress(m) ==
  \/ TakeWrite(m) \/ TakeConfirm(m) \/ RelWrite(m) \/ RelConfirm(m) \/ NoteWrite(m) \/ NoteConfirm(m)
  \/ CloseSend(m) \/ CloseOffline(m) \/ CreateSend(m) \/ CreateOffline(m) \/ NetUp(m) \/ Drain(m)

\* Cada comando que empezo termina, la red vuelve y la cola sale (el reloj de la oficina, cada minuto). Lo que no es
\* justo: que una sesion empiece un comando nuevo, o que la red se corte. Una justicia por maquina alcanza: cada una
\* sigue un solo comando a la vez, y la red y la cola se mueven una cantidad finita de veces
FairSpec == Spec /\ \A m \in Machines : WF_vars(Progress(m) /\ Mark)

-----------------------------------------------------------------------------
\* Una ficha tiene un solo dueno a la vez: nunca dos sesiones oyeron "es tuya" sobre la misma ficha sin soltarla
OneOwner == \A m1, m2 \in Machines : m1 # m2 => ~(owns[m1] /\ owns[m2])

\* Ningun numero se repite: cada fila del sitio tiene un T-n que el contador ya dio, y un alta da una sola ficha
\* aunque su respuesta se corte y salga otra vez de la cola
NoRepeatedNumber ==
  /\ \A i \in Ids : site[i].e # "ausente" => i <= ultimo
  /\ \A i, j \in Ids : (i # j /\ site[i].e # "ausente" /\ site[j].e # "ausente") => site[i].by # site[j].by

\* Una clave abierta es una sola ficha: dar de alta la misma clave devuelve la que ya esta
OneFichaPerKey == \A i, j \in Ids : (i # j /\ site[i].k = "K" /\ site[j].k = "K") => ~(Open(site[i]) /\ Open(site[j]))

\* Una ficha cerrada en el sitio sigue cerrada: ninguna escritura vieja la vuelve a abrir
ClosedStaysClosed == wasClosed => site[1].e = "hecho"

\* Una nota no cae sobre una ficha cerrada sin aviso: a quien le dijeron "nota sumada", la sumo a una ficha abierta
NoteNotOnClosed == \A m \in Machines : ~(toldNote[m] /\ noteClosed[m])

\* Una nota sumada no se pierde: a quien le dijeron "nota sumada", su nota sigue en la ficha
NoNoteLost == \A m \in Machines : toldNote[m] => m \in site[1].n

\* Liveness: un cierre dicho a una sesion termina cerrado en el sitio, o la sesion oye que no se cerro
CloseReachesSite == \A m \in Machines : toldClosed[m] ~> (site[1].e = "hecho" \/ warnedClose[m])

\* Liveness: lo que una maquina tiene en cola termina en el sitio (la cola se vacia)
QueueEndsOnSite == \A m \in Machines : (queue[m] # <<>>) ~> (queue[m] = <<>>)
=============================================================================
