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
(*   lleva "antes", lo que vio la maquina: si la fila ya no esta asi, el   *)
(*   sitio contesta choque y no escribe (shared-board deUnaFila,           *)
(*   choqueDeAntes). Un cambio lleva su id de pedido: uno repetido         *)
(*   devuelve la respuesta guardada y no se aplica dos veces (atender).    *)
(*   El sitio no mira si la fila esta cerrada: set escribe tambien sobre   *)
(*   una fila hecha (board-core changes.set).                              *)
(*                                                                         *)
(*   Cada maquina tiene una copia de lo ultimo que leyo y una cola para    *)
(*   lo que no pudo mandar (board-remote escribirUno, encolar). La cola    *)
(*   sale en orden, antes de cualquier comando con red (decidir, drain) y  *)
(*   con el reloj de la oficina (server.js, vaciarCola). Un renglon en     *)
(*   choque queda en la cola y arrastra a los de su misma fila.            *)
(*                                                                         *)
(*   pending.js lee primero el sitio (site-connector abiertos con fresco:  *)
(*   board.js check) y decide con esa lectura. Despues escribe por un      *)
(*   proceso hijo (board.js set, close o add) que vuelve a leer el sitio   *)
(*   y arma "antes" con esa segunda lectura (board-remote compartido,      *)
(*   filaDeLaCopia), no con la primera. tomar, soltar y anotar van sin     *)
(*   cola (--no-queue); crear y cerrar, con cola.                          *)
(*                                                                         *)
(* El modelo tiene una sola ficha (T-1) para tomar, soltar, anotar y       *)
(* cerrar, y una clave K que las dos maquinas pueden dar de alta. Cada     *)
(* maquina corre un comando por vez: es una sesion. La lectura del hijo y  *)
(* su escritura son un solo paso: entre las dos, el choque ya protege.     *)
(***************************************************************************)
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS Machines,         \* las maquinas, cada una con una sesion que corre pending.js
          MaxOps,           \* cuantos comandos corre cada maquina
          MaxDowns,         \* cuantas veces se corta la red, entre las dos maquinas
          FixAntes,         \* arreglo A: tomar, soltar y anotar mandan como "antes" lo que leyeron ellos (y el estado)
          FixCloseNoQueue,  \* arreglo B: cerrar va sin cola, como tomar y anotar: sin red dice que no cerro
          FixKey            \* arreglo C: el sitio da de alta una clave abierta una sola vez y devuelve la que ya esta

VARIABLES site,        \* site[i]: la fila T-i del sitio: [k clave, e estado, q quien, n notas, by el alta que la creo]
          ultimo,      \* el ultimo T-n que dio el sitio
          applied,     \* los ids de pedido que el sitio ya aplico (meta.pedidos)
          net,         \* net[m]: "up" | "down"
          downs,       \* cuantas veces se corto la red
          copy,        \* copy[m]: la copia del sitio en la maquina (tablero-sitio.json): T-1 y si K esta abierta
          queue,       \* queue[m]: la cola (tablero-cola.jsonl): [cmd, ped, antesE, st "pend" | "choque"]
          pc,          \* en que paso del comando esta cada maquina
          seenE, seenQ, seenN,  \* lo que leyo el comando en su primera lectura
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
NoPend(m) == \A i \in 1..Len(queue[m]) : queue[m][i].st # "pend"
\* con red, decidir manda la cola antes de leer (drain): un comando con red no lee con la cola sin mandar
CanRead(m) == net[m] = "up" => NoPend(m)
DropAt(sq, i) == SubSeq(sq, 1, i - 1) \o SubSeq(sq, i + 1, Len(sq))

\* el alta en el sitio (shared-board comandos.add -> board-core changes.add y numberRows): T-(ultimo+1).
\* Con FixKey, si la clave ya esta abierta, devuelve esa y no suma otra
AddSite(s, u, p) == IF FixKey /\ OpenK(s) # {} THEN s
                    ELSE [s EXCEPT ![u + 1] = [k |-> "K", e |-> "libre", q |-> Nadie, n |-> {}, by |-> p]]
AddUlt(s, u) == IF FixKey /\ OpenK(s) # {} THEN u ELSE u + 1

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

\* el hijo de B.set con --no-queue (board-remote compartido + escribirUno): sin red no escribe. Con red vuelve a leer
\* el sitio y arma "antes" con esa lectura (hoy) o con la del comando (FixAntes). El sitio aplica si la fila sigue asi
WriteQE(m, from, to, newE, newQ) ==
  /\ pc[m] = from
  /\ IF net[m] = "down"
       THEN /\ wrote' = [wrote EXCEPT ![m] = FALSE] /\ UNCHANGED <<site, copy>>
       ELSE /\ NoPend(m)
            /\ LET r == site[1]
                   aE == IF FixAntes THEN seenE[m] ELSE r.e
                   aQ == IF FixAntes THEN seenQ[m] ELSE r.q
                   ok == r.e # "ausente" /\ r.e = aE /\ r.q = aQ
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

\* el hijo de B.set nota=... con --no-queue. Sin red, o con choque: "el tablero no la anoto" y la guarda en el
\* historial (avisado). Hoy "antes" es la nota que relee el hijo; el sitio no mira si la ficha ya esta cerrada
NoteWrite(m) ==
  /\ pc[m] = "note2"
  /\ IF net[m] = "down"
       THEN /\ End(m) /\ UNCHANGED <<site, copy, noteClosed>>
       ELSE /\ NoPend(m)
            /\ LET r == site[1]
                   aN == IF FixAntes THEN seenN[m] ELSE r.n
                   ok == r.e # "ausente" /\ r.n = aN /\ (FixAntes => r.e = seenE[m])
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
       THEN /\ pc' = [pc EXCEPT ![m] = "close2"] /\ UNCHANGED <<ops, seenE, seenQ, seenN, wrote>>
       ELSE End(m)
  /\ UNCHANGED <<site, ultimo, applied, net, downs, queue, triedNote, triedCreate, owns, toldClosed, warnedClose, toldNote, noteClosed>>

\* el hijo de B.close con red: relee, "antes" = el estado que relee, el sitio cierra. Si la respuesta se corta
\* (cut), el sitio ya cerro y la maquina lo encola con el mismo id de pedido (escribirUno). cerrar dice "cerrado"
\* con el codigo 0 del hijo, este en el sitio o en la cola
CloseSend(m) ==
  /\ pc[m] = "close2" /\ net[m] = "up" /\ NoPend(m)
  /\ \E cut \in BOOLEAN :
       LET r == site[1]
           s2 == IF r.e = "hecho" THEN site ELSE [site EXCEPT ![1].e = "hecho"]
       IN /\ site' = s2 /\ applied' = applied \cup {Ped(m)}
          /\ IF ~cut
               THEN /\ copy' = [copy EXCEPT ![m] = Snap(s2)] /\ toldClosed' = [toldClosed EXCEPT ![m] = TRUE]
                    /\ UNCHANGED <<queue, warnedClose>>
             ELSE IF FixCloseNoQueue
               THEN /\ copy' = [copy EXCEPT ![m] = Snap(site)] /\ warnedClose' = [warnedClose EXCEPT ![m] = TRUE]
                    /\ UNCHANGED <<queue, toldClosed>>
             ELSE /\ copy' = [copy EXCEPT ![m] = Snap(site)]
                  /\ queue' = [queue EXCEPT ![m] = Append(@, [cmd |-> "close", ped |-> Ped(m), antesE |-> r.e, st |-> "pend"])]
                  /\ toldClosed' = [toldClosed EXCEPT ![m] = TRUE] /\ UNCHANGED warnedClose
  /\ End(m)
  /\ UNCHANGED <<ultimo, net, downs, triedNote, triedCreate, owns, toldNote, noteClosed>>

\* el hijo de B.close sin red: "antes" = el estado de la copia, va a la cola, y cerrar dice "cerrado"
CloseOffline(m) ==
  /\ pc[m] = "close2" /\ net[m] = "down"
  /\ IF FixCloseNoQueue
       THEN /\ warnedClose' = [warnedClose EXCEPT ![m] = TRUE] /\ UNCHANGED <<queue, toldClosed>>
       ELSE /\ queue' = [queue EXCEPT ![m] = Append(@, [cmd |-> "close", ped |-> Ped(m), antesE |-> copy[m].r1.e, st |-> "pend"])]
            /\ toldClosed' = [toldClosed EXCEPT ![m] = TRUE] /\ UNCHANGED warnedClose
  /\ End(m)
  /\ UNCHANGED <<site, ultimo, applied, net, downs, copy, triedNote, triedCreate, owns, toldNote, noteClosed>>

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
  /\ pc[m] = "create2" /\ net[m] = "up" /\ NoPend(m) /\ ultimo < 4
  /\ \E cut \in BOOLEAN :
       /\ site' = AddSite(site, ultimo, Ped(m)) /\ ultimo' = AddUlt(site, ultimo) /\ applied' = applied \cup {Ped(m)}
       /\ IF ~cut
            THEN /\ copy' = [copy EXCEPT ![m] = Snap(AddSite(site, ultimo, Ped(m)))] /\ UNCHANGED queue
            ELSE /\ copy' = [copy EXCEPT ![m] = Snap(site)]
                 /\ queue' = [queue EXCEPT ![m] = Append(@, [cmd |-> "add", ped |-> Ped(m), antesE |-> "-", st |-> "pend"])]
  /\ End(m)
  /\ UNCHANGED <<net, downs, triedNote, triedCreate, owns, toldClosed, warnedClose, toldNote, noteClosed>>

\* el hijo de B.add sin red: a la cola como pendiente-n
CreateOffline(m) ==
  /\ pc[m] = "create2" /\ net[m] = "down"
  /\ queue' = [queue EXCEPT ![m] = Append(@, [cmd |-> "add", ped |-> Ped(m), antesE |-> "-", st |-> "pend"])]
  /\ End(m)
  /\ UNCHANGED <<site, ultimo, applied, net, downs, copy, triedNote, triedCreate, owns, toldClosed, warnedClose, toldNote, noteClosed>>

-----------------------------------------------------------------------------
\* board-remote drain: el primer renglon pendiente de la cola sale. Un pedido ya aplicado devuelve su respuesta y sale.
\* Un close con "antes" que ya no es el estado de la fila queda en choque, en la cola, y arrastra a los de su fila.
\* Lo corre el reloj de la oficina o cualquier comando con red: el renglon del choque no llega a la sesion que cerro
Drain(m) ==
  /\ net[m] = "up"
  /\ \E i \in 1..Len(queue[m]) :
       /\ queue[m][i].st = "pend"
       /\ \A j \in 1..(i - 1) : queue[m][j].st # "pend"
       /\ LET x == queue[m][i]
              r == site[1]
              dragged == x.cmd = "close" /\ \E j \in 1..(i - 1) : queue[m][j].cmd = "close" /\ queue[m][j].st = "choque"
              choca == x.cmd = "close" /\ ~dragged /\ x.ped \notin applied /\ r.e # x.antesE
              stays == dragged \/ choca
              s2 == IF stays \/ x.ped \in applied THEN site
                    ELSE IF x.cmd = "add" THEN AddSite(site, ultimo, x.ped)
                    ELSE IF r.e = "hecho" THEN site ELSE [site EXCEPT ![1].e = "hecho"]
          IN /\ x.cmd = "add" => ultimo < 4
             /\ site' = s2
             /\ ultimo' = IF ~stays /\ x.cmd = "add" /\ x.ped \notin applied THEN AddUlt(site, ultimo) ELSE ultimo
             /\ applied' = IF stays THEN applied ELSE applied \cup {x.ped}
             /\ queue' = IF stays THEN [queue EXCEPT ![m][i].st = "choque"] ELSE [queue EXCEPT ![m] = DropAt(queue[m], i)]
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
