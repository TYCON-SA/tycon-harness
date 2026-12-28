---------------------------- MODULE SignatureToday ----------------------------
(***************************************************************************)
(* La firma de hoy (owner-window.js + owner-approvals.js), para UN pedido  *)
(* de firma de UNA sesion. La sesion tiene dos manos con el mismo id: el   *)
(* agente de la pestana ("main") y un agente de fondo ("bg").              *)
(*                                                                         *)
(*   el freno niega -> cuadro -> click (el gancho lo anota, "libre")       *)
(*   -> la sesion repite el comando -> el freno vence lo viejo, gasta el    *)
(*   click ("usada") y escribe el pedido -> el guion consume el pedido y   *)
(*   escribe la constancia ("aplicada").                                    *)
(*                                                                         *)
(* ver: la huella de lo que se pide. Sube cuando cambia lo pedido entre el *)
(* cuadro y el click (la lista, el plan, el comando): el click viejo ya no *)
(* coincide con la pregunta nueva.                                          *)
(*                                                                         *)
(* La sesion se puede cerrar (Close: no vuelve) o, si es de fondo, parar y *)
(* volver con `relaunch` (Stop, Relaunch). La retomada tiene otro id: el   *)
(* click sin usar le pasa una vez (owner-approvals.js `buscarHeredada`), y *)
(* el pedido y lo anotado de la vieja quedan para owner-next.              *)
(***************************************************************************)
EXTENDS Naturals, FiniteSets

CONSTANTS NClicks,   \* cuantos clicks puede dar el dueno en la corrida
          MaxVer,    \* cuantas veces puede cambiar lo pedido
          NoRunHook, \* TRUE: el comando firmado puede salir 126/127 y corre devolverSiNoCorrio
          OtherBrake, \* TRUE: otro freno puede negar el comando despues de que este escribio el pedido
          CanClose,   \* TRUE: la sesion se puede cerrar a mitad de camino
          CanStop     \* TRUE: la sesion de fondo se puede parar y relanzar, una vez

Ids   == 1..NClicks
Hands == {"main", "bg"}
NoPedido == [st |-> "none", a |-> 0, recien |-> FALSE]

VARIABLES ver,      \* la huella vigente de lo pedido
          shown,    \* la huella de la pregunta que se mostro (0: ninguna)
          appr,     \* los clicks: st none|libre|usada|aplicada, v la huella, ret si ya se devolvio una vez
          pedido,   \* el registro de la ventana: vigente con el click que gasto
          nc,       \* el gancho de "no corrio" (exit 126/127) entre su marca y su rename: el id, o 0
          applied,  \* cuantas constancias se escribieron
          life,     \* la sesion: viva | parada | cerrada
          relaunched, \* ya se relanzo una vez
          owner,    \* el dueno esta o no
          rec,      \* los clicks perdidos anotados en perdidos/<sesion>.jsonl, sin decir todavia (T-1315)
          old,      \* los clicks gastados de la sesion vieja tras el relanzamiento: su pedido y lo anotado
          told      \* los clicks perdidos que alguien ya le dijo a la persona

vars == <<ver, shown, appr, pedido, nc, applied, life, relaunched, owner, rec, old, told>>

alive == life = "viva"

TypeOK ==
  /\ ver \in 1..MaxVer /\ shown \in 0..MaxVer
  /\ appr \in [Ids -> [st : {"none", "libre", "usada", "aplicada"}, v : 0..MaxVer, ret : BOOLEAN]]
  /\ pedido \in [st : {"none", "vigente"}, a : 0..NClicks, recien : BOOLEAN]
  /\ nc \in 0..NClicks /\ applied \in 0..NClicks
  /\ life \in {"viva", "parada", "cerrada"} /\ relaunched \in BOOLEAN /\ owner \in {"presente", "ausente"}
  /\ rec \subseteq Ids /\ old \subseteq Ids /\ told \subseteq Ids

Init ==
  /\ ver = 1 /\ shown = 0
  /\ appr = [i \in Ids |-> [st |-> "none", v |-> 0, ret |-> FALSE]]
  /\ pedido = NoPedido /\ nc = 0 /\ applied = 0
  /\ life = "viva" /\ relaunched = FALSE /\ owner \in {"presente", "ausente"}
  /\ rec = {} /\ old = {} /\ told = {}

\* devolverLaAprobacion: una sola vez por click (la marca devueltas/<id> con wx); la segunda vez queda gastado
Devolver(ap, k) ==
  IF ap[k].ret THEN ap ELSE [ap EXCEPT ![k] = [@ EXCEPT !.st = "libre", !.ret = TRUE]]

\* la segunda vez el click se anota como perdido de la sesion (anotarClickPerdido)
Anotar(ap, k) == IF k > 0 /\ ap[k].ret THEN rec \cup {k} ELSE rec

\* vencerPedidos: lo que hace el freno con el pedido vigente ante cualquier comando de la sesion.
\* Un comando de un agente de fondo no vence el pedido recien escrito (PEDIDO_RECIEN_ESCRITO_MS).
Vence(h) == pedido.st = "vigente" /\ ~(h = "bg" /\ pedido.recien)

\* El freno niega el comando y arma el cuadro con la huella vigente. Su respuesta (deny o ask) dice los clicks
\* perdidos anotados de la sesion (avisoDeClicksPerdidos).
Deny ==
  /\ alive /\ applied = 0
  /\ shown' = ver
  /\ told' = told \cup rec /\ rec' = {}
  /\ UNCHANGED <<ver, appr, pedido, nc, applied, life, relaunched, owner, old>>

\* En Windows, owner-decisions.js show muestra el cuadro que daria el freno, antes del comando y sin escribir nada
\* (owner-window.js cuadroSinEfectos): la misma pregunta con la huella vigente, sin negativa y sin decir clicks perdidos.
\* Vale igual con el tipo (show <tipo> -- ...) que con el comando de cualquier firma (show -- <comando>)
Show ==
  /\ alive /\ applied = 0
  /\ shown' = ver
  /\ UNCHANGED <<ver, appr, pedido, nc, applied, life, relaunched, owner, rec, old, told>>

\* El dueno contesta "Si, aprobar" a la pregunta que se mostro (aunque ya no sea la vigente)
Click(i) ==
  /\ owner = "presente" /\ shown > 0
  /\ appr[i].st = "none"
  /\ appr' = [appr EXCEPT ![i] = [st |-> "libre", v |-> shown, ret |-> FALSE]]
  /\ UNCHANGED <<ver, shown, pedido, nc, applied, life, relaunched, owner, rec, old, told>>

\* Cambia lo pedido (la lista, el plan, el comando) despues de mostrar el cuadro
ChangeWorld ==
  /\ ver < MaxVer /\ ver' = ver + 1
  /\ UNCHANGED <<shown, appr, pedido, nc, applied, life, relaunched, owner, rec, old, told>>

\* Una mano repite el comando firmado: el freno vence lo viejo y, con un click libre de la huella vigente,
\* lo gasta y escribe el pedido. escribirRegistro devuelve el click del pedido que pisa (T-1316).
Repeat(h) ==
  /\ alive /\ applied = 0
  \* la pestana repite con su pedido aun vigente solo si su comando anterior no corrio: lo nego otro freno
  /\ (h = "main" /\ pedido.st = "vigente") => OtherBrake
  \* la pestana es secuencial: su comando siguiente llega despues de que termino su gancho de "no corrio"
  /\ h = "main" => nc = 0
  /\ LET vence == Vence(h)
         a1 == IF vence THEN Devolver(appr, pedido.a) ELSE appr
         pisa == ~vence /\ pedido.st = "vigente"
         a2 == IF pisa THEN Devolver(a1, pedido.a) ELSE a1
         r1 == IF vence \/ pisa THEN Anotar(appr, pedido.a) ELSE rec
     IN \E i \in Ids :
          /\ a2[i].st = "libre" /\ a2[i].v = ver
          /\ appr' = [a2 EXCEPT ![i].st = "usada"]
          /\ pedido' = [st |-> "vigente", a |-> i, recien |-> TRUE]
          /\ rec' = r1
  /\ UNCHANGED <<ver, shown, nc, applied, life, relaunched, owner, old, told>>

\* Otro comando cualquiera de una mano pasa por el freno: vence el pedido (y devuelve su click una vez)
OtherCommand(h) ==
  /\ alive /\ Vence(h)
  /\ h = "main" => nc = 0
  /\ pedido' = NoPedido
  /\ appr' = Devolver(appr, pedido.a)
  /\ rec' = Anotar(appr, pedido.a)
  /\ UNCHANGED <<ver, shown, nc, applied, life, relaunched, owner, old, told>>

\* Pasa el minuto: el pedido deja de ser recien escrito
Age ==
  /\ pedido.recien
  /\ pedido' = [pedido EXCEPT !.recien = FALSE]
  /\ UNCHANGED <<ver, shown, appr, nc, applied, life, relaunched, owner, rec, old, told>>

\* El guion de la firma consume el pedido (rename atomico) y escribe la constancia
Script ==
  /\ pedido.st = "vigente" /\ alive /\ nc = 0
  /\ applied' = applied + 1
  /\ appr' = [appr EXCEPT ![pedido.a].st = "aplicada"]
  /\ pedido' = NoPedido
  /\ UNCHANGED <<ver, shown, nc, life, relaunched, owner, rec, old, told>>

\* devolverSiNoCorrio, en dos pasos como el codigo: primero la marca devueltas/<id> (wx), despues el rename
NoRunMark ==
  /\ NoRunHook
  /\ pedido.st = "vigente" /\ nc = 0 /\ ~appr[pedido.a].ret
  /\ appr' = [appr EXCEPT ![pedido.a].ret = TRUE]
  /\ nc' = pedido.a
  /\ UNCHANGED <<ver, shown, pedido, applied, life, relaunched, owner, rec, old, told>>

NoRunRename ==
  /\ nc > 0 /\ nc' = 0
  /\ IF pedido.st = "vigente" /\ pedido.a = nc
       THEN /\ pedido' = NoPedido
            /\ appr' = [appr EXCEPT ![nc].st = "libre"]
       ELSE UNCHANGED <<pedido, appr>>
  /\ UNCHANGED <<ver, shown, applied, life, relaunched, owner, rec, old, told>>

\* La sesion se cierra a mitad de paso, y no vuelve
Close ==
  /\ CanClose /\ alive /\ life' = "cerrada"
  /\ UNCHANGED <<ver, shown, appr, pedido, nc, applied, relaunched, owner, rec, old, told>>

\* La sesion de fondo se para (stop, o Claude Code la para por quieta): se puede relanzar
Stop ==
  /\ CanStop /\ alive /\ ~relaunched /\ life' = "parada"
  /\ UNCHANGED <<ver, shown, appr, pedido, nc, applied, relaunched, owner, rec, old, told>>

\* relaunch: la retomada tiene otro id. Sus clicks libres le pasan (la misma pregunta, en la conversacion copiada); el
\* pedido de la vieja y lo anotado de la vieja ya no son suyos: quedan para owner-next, con la vieja ya cerrada
Relaunch ==
  /\ life = "parada" /\ nc = 0
  /\ life' = "viva" /\ relaunched' = TRUE
  /\ old' = old \cup rec \cup (IF pedido.st = "vigente" THEN {pedido.a} ELSE {})
  /\ rec' = {} /\ pedido' = NoPedido
  /\ UNCHANGED <<ver, shown, appr, nc, applied, owner, told>>

OwnerMoves ==
  /\ owner' = IF owner = "presente" THEN "ausente" ELSE "presente"
  /\ UNCHANGED <<ver, shown, appr, pedido, nc, applied, life, relaunched, rec, old, told>>

\* T-1317: la sesion repite con un click libre de una pregunta que cambio; el freno contesta LO_MOSTRADO_CAMBIO
\* y la sesion se lo dice a la persona. Sin repetir, nadie lo dice.
StaleTold ==
  /\ alive /\ applied = 0
  /\ \E i \in Ids : appr[i].st = "libre" /\ appr[i].v # ver /\ i \notin told /\ told' = told \cup {i}
  /\ UNCHANGED <<ver, shown, appr, pedido, nc, applied, life, relaunched, owner, rec, old>>

\* owner-next borra el renglon de una sesion cerrada y dice sus clicks sin usar (clickSinUsar, T-1318) y los gastados:
\* el pedido que ningun guion consumio y lo anotado en perdidos/ (gastadosDeCerradas, T-1344). Una parada no cuenta como
\* cerrada. Lo de la vieja, una vez relanzada, se dice igual
Orphans ==
  /\ \E i \in Ids :
       /\ i \notin told
       /\ \/ life = "cerrada" /\ appr[i].st \in {"libre", "usada"}
          \/ i \in old
       /\ told' = told \cup {i}
  /\ UNCHANGED <<ver, shown, appr, pedido, nc, applied, life, relaunched, owner, rec, old>>

Next ==
  \/ Deny \/ Show \/ \E i \in Ids : Click(i) \/ ChangeWorld
  \/ \E h \in Hands : Repeat(h) \/ OtherCommand(h)
  \/ Age \/ Script \/ NoRunMark \/ NoRunRename \/ Close \/ Stop \/ Relaunch \/ OwnerMoves
  \/ StaleTold \/ Orphans

Spec == Init /\ [][Next]_vars

\* Una sesion viva que no tiene su firma vuelve a pedirla (Deny), y quien pasa la lista corre owner-next (Orphans).
\* Nadie esta obligado a relanzar una parada.
FairSpec == Spec /\ WF_vars(Deny) /\ WF_vars(StaleTold) /\ WF_vars(Orphans) /\ WF_vars(Script)
                 /\ WF_vars(NoRunRename) /\ WF_vars(Age)
\* Con quien relanza la parada
RelaunchSpec == FairSpec /\ WF_vars(Relaunch)

-----------------------------------------------------------------------------
(* Las propiedades. Cada una se corre sola (un .cfg por propiedad).        *)

\* Nada entra sin click: cada constancia tiene un click aplicado
NoApplyWithoutClick == applied = Cardinality({i \in Ids : appr[i].st = "aplicada"})

\* Una firma no se aplica dos veces: a lo sumo una constancia por click
NoDoubleApply == applied <= Cardinality({i \in Ids : appr[i].st # "none"})

\* Un click gastado sin efecto queda anotado o dicho en el momento (H1, H2)
LostClickRecorded ==
  \A i \in Ids : (appr[i].st = "usada" /\ ~(pedido.st = "vigente" /\ pedido.a = i)) => i \in rec \cup old \cup told

\* Un click que no va a firmar nada: gastado sin pedido (H1, H2), libre de una pregunta vieja (H3), o de una sesion
\* cerrada (H4). Si la firma salio con otro click, no hay perdida.
Lost(i) ==
  /\ applied = 0 /\ i \notin told
  /\ \/ appr[i].st = "usada" /\ ~(pedido.st = "vigente" /\ pedido.a = i)
     \/ appr[i].st = "libre" /\ appr[i].v # ver
     \/ life = "cerrada" /\ appr[i].st \in {"libre", "usada"}

\* Un click gastado de una sesion cerrada, sin firma, termina dicho (con FairSpec)
ClosedSpentClickKnown ==
  \A i \in Ids : (life = "cerrada" /\ applied = 0 /\ appr[i].st = "usada") ~> (i \in told)

\* Liveness (con FairSpec): todo click perdido termina dicho a la persona
LostClickTold == \A i \in Ids : Lost(i) ~> (i \in told \/ applied > 0)
=============================================================================
