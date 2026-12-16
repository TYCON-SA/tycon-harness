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
(***************************************************************************)
EXTENDS Naturals, FiniteSets

CONSTANTS NClicks,   \* cuantos clicks puede dar el dueno en la corrida
          MaxVer,    \* cuantas veces puede cambiar lo pedido
          NoRunHook, \* TRUE: el comando firmado puede salir 126/127 y corre devolverSiNoCorrio
          OtherBrake, \* TRUE: otro freno puede negar el comando despues de que este escribio el pedido
          CanClose,   \* TRUE: la sesion se puede cerrar a mitad de camino
          Notices     \* TRUE: los avisos de main (#2916): el click perdido se anota y se dice; FALSE: el 15/12

Ids   == 1..NClicks
Hands == {"main", "bg"}
NoPedido == [st |-> "none", a |-> 0, recien |-> FALSE]

VARIABLES ver,      \* la huella vigente de lo pedido
          shown,    \* la huella de la pregunta que se mostro (0: ninguna)
          appr,     \* los clicks: st none|libre|usada|aplicada, v la huella, ret si ya se devolvio una vez
          pedido,   \* el registro de la ventana: vigente con el click que gasto
          nc,       \* el gancho de "no corrio" (exit 126/127) entre su marca y su rename: el id, o 0
          applied,  \* cuantas constancias se escribieron
          alive,    \* la sesion sigue viva
          owner,    \* el dueno esta o no
          rec,      \* los clicks perdidos anotados en perdidos/<sesion>.jsonl, sin decir todavia (T-1315)
          told      \* los clicks perdidos que alguien ya le dijo a la persona

vars == <<ver, shown, appr, pedido, nc, applied, alive, owner, rec, told>>

TypeOK ==
  /\ ver \in 1..MaxVer /\ shown \in 0..MaxVer
  /\ appr \in [Ids -> [st : {"none", "libre", "usada", "aplicada"}, v : 0..MaxVer, ret : BOOLEAN]]
  /\ pedido \in [st : {"none", "vigente"}, a : 0..NClicks, recien : BOOLEAN]
  /\ nc \in 0..NClicks /\ applied \in 0..NClicks
  /\ alive \in BOOLEAN /\ owner \in {"presente", "ausente"}
  /\ rec \subseteq Ids /\ told \subseteq Ids

Init ==
  /\ ver = 1 /\ shown = 0
  /\ appr = [i \in Ids |-> [st |-> "none", v |-> 0, ret |-> FALSE]]
  /\ pedido = NoPedido /\ nc = 0 /\ applied = 0
  /\ alive = TRUE /\ owner \in {"presente", "ausente"}
  /\ rec = {} /\ told = {}

\* devolverLaAprobacion: una sola vez por click (la marca devueltas/<id> con wx); la segunda vez queda gastado
Devolver(ap, k) ==
  IF ap[k].ret THEN ap ELSE [ap EXCEPT ![k] = [@ EXCEPT !.st = "libre", !.ret = TRUE]]

\* con los avisos de main, la segunda vez el click se anota como perdido de la sesion (anotarClickPerdido)
Anotar(ap, k) == IF Notices /\ k > 0 /\ ap[k].ret THEN rec \cup {k} ELSE rec

\* vencerPedidos: lo que hace el freno con el pedido vigente ante cualquier comando de la sesion.
\* Un comando de un agente de fondo no vence el pedido recien escrito (PEDIDO_RECIEN_ESCRITO_MS).
Vence(h) == pedido.st = "vigente" /\ ~(h = "bg" /\ pedido.recien)

\* El freno niega el comando y arma el cuadro con la huella vigente
\* Con los avisos de main, la respuesta del freno (deny o ask) dice los clicks perdidos anotados de la sesion.
Deny ==
  /\ alive /\ applied = 0
  /\ shown' = ver
  /\ told' = told \cup rec /\ rec' = {}
  /\ UNCHANGED <<ver, appr, pedido, nc, applied, alive, owner>>

\* El dueno contesta "Si, aprobar" a la pregunta que se mostro (aunque ya no sea la vigente)
Click(i) ==
  /\ owner = "presente" /\ shown > 0
  /\ appr[i].st = "none"
  /\ appr' = [appr EXCEPT ![i] = [st |-> "libre", v |-> shown, ret |-> FALSE]]
  /\ UNCHANGED <<ver, shown, pedido, nc, applied, alive, owner, rec, told>>

\* Cambia lo pedido (la lista, el plan, el comando) despues de mostrar el cuadro
ChangeWorld ==
  /\ ver < MaxVer /\ ver' = ver + 1
  /\ UNCHANGED <<shown, appr, pedido, nc, applied, alive, owner, rec, told>>

\* Una mano repite el comando firmado: el freno vence lo viejo y, con un click libre de la huella vigente,
\* lo gasta y escribe el pedido. Si el pedido viejo sigue (de fondo, recien escrito), escribirRegistro lo
\* renombra a vencido SIN devolver su click.
Repeat(h) ==
  /\ alive /\ applied = 0
  \* la pestana repite con su pedido aun vigente solo si su comando anterior no corrio: lo nego otro freno
  /\ (h = "main" /\ pedido.st = "vigente") => OtherBrake
  \* la pestana es secuencial: su comando siguiente llega despues de que termino su gancho de "no corrio"
  /\ h = "main" => nc = 0
  /\ LET vence == Vence(h)
         a1 == IF vence THEN Devolver(appr, pedido.a) ELSE appr
         \* T-1316 (main): escribirRegistro devuelve el click del pedido que pisa; antes lo perdia
         pisa == ~vence /\ pedido.st = "vigente"
         a2 == IF pisa /\ Notices THEN Devolver(a1, pedido.a) ELSE a1
         r1 == IF vence \/ (pisa /\ Notices) THEN Anotar(appr, pedido.a) ELSE rec
     IN \E i \in Ids :
          /\ a2[i].st = "libre" /\ a2[i].v = ver
          /\ appr' = [a2 EXCEPT ![i].st = "usada"]
          /\ pedido' = [st |-> "vigente", a |-> i, recien |-> TRUE]
          /\ rec' = r1
  /\ UNCHANGED <<ver, shown, nc, applied, alive, owner, told>>

\* Otro comando cualquiera de una mano pasa por el freno: vence el pedido (y devuelve su click una vez)
OtherCommand(h) ==
  /\ Vence(h)
  /\ h = "main" => nc = 0
  /\ pedido' = NoPedido
  /\ appr' = Devolver(appr, pedido.a)
  /\ rec' = Anotar(appr, pedido.a)
  /\ UNCHANGED <<ver, shown, nc, applied, alive, owner, told>>

\* Pasa el minuto: el pedido deja de ser recien escrito
Age ==
  /\ pedido.recien
  /\ pedido' = [pedido EXCEPT !.recien = FALSE]
  /\ UNCHANGED <<ver, shown, appr, nc, applied, alive, owner, rec, told>>

\* El guion de la firma consume el pedido (rename atomico) y escribe la constancia
Script ==
  /\ pedido.st = "vigente" /\ alive /\ nc = 0
  /\ applied' = applied + 1
  /\ appr' = [appr EXCEPT ![pedido.a].st = "aplicada"]
  /\ pedido' = NoPedido
  /\ UNCHANGED <<ver, shown, nc, alive, owner, rec, told>>

\* devolverSiNoCorrio, en dos pasos como el codigo: primero la marca devueltas/<id> (wx), despues el rename
NoRunMark ==
  /\ NoRunHook
  /\ pedido.st = "vigente" /\ nc = 0 /\ ~appr[pedido.a].ret
  /\ appr' = [appr EXCEPT ![pedido.a].ret = TRUE]
  /\ nc' = pedido.a
  /\ UNCHANGED <<ver, shown, pedido, applied, alive, owner, rec, told>>

NoRunRename ==
  /\ nc > 0 /\ nc' = 0
  /\ IF pedido.st = "vigente" /\ pedido.a = nc
       THEN /\ pedido' = NoPedido
            /\ appr' = [appr EXCEPT ![nc].st = "libre"]
       ELSE UNCHANGED <<pedido, appr>>
  /\ UNCHANGED <<ver, shown, applied, alive, owner, rec, told>>

\* La sesion se cierra a mitad de paso
Close ==
  /\ CanClose /\ alive /\ alive' = FALSE
  /\ UNCHANGED <<ver, shown, appr, pedido, nc, applied, owner, rec, told>>

OwnerMoves ==
  /\ owner' = IF owner = "presente" THEN "ausente" ELSE "presente"
  /\ UNCHANGED <<ver, shown, appr, pedido, nc, applied, alive, rec, told>>

\* T-1317 (main): la sesion repite con un click libre de una pregunta que cambio; el freno contesta LO_MOSTRADO_CAMBIO
\* y la sesion se lo dice a la persona. Sin repetir, nadie lo dice.
StaleTold ==
  /\ Notices /\ alive /\ applied = 0
  /\ \E i \in Ids : appr[i].st = "libre" /\ appr[i].v # ver /\ i \notin told /\ told' = told \cup {i}
  /\ UNCHANGED <<ver, shown, appr, pedido, nc, applied, alive, owner, rec>>

\* T-1318 (main): owner-next borra el renglon de una sesion cerrada y dice los clicks SIN USAR (clickSinUsar: los que
\* no estan en usadas/). Un click gastado en un pedido que nadie consumio no es "sin usar": no lo dice.
Orphans ==
  /\ Notices /\ ~alive
  /\ \E i \in Ids : appr[i].st = "libre" /\ i \notin told /\ told' = told \cup {i}
  /\ UNCHANGED <<ver, shown, appr, pedido, nc, applied, alive, owner, rec>>

Next ==
  \/ Deny \/ \E i \in Ids : Click(i) \/ ChangeWorld
  \/ \E h \in Hands : Repeat(h) \/ OtherCommand(h)
  \/ Age \/ Script \/ NoRunMark \/ NoRunRename \/ Close \/ OwnerMoves
  \/ StaleTold \/ Orphans

Spec == Init /\ [][Next]_vars

\* Una sesion viva que no tiene su firma vuelve a pedirla (Deny), y quien pasa la lista corre owner-next (Orphans)
FairSpec == Spec /\ WF_vars(Deny) /\ WF_vars(StaleTold) /\ WF_vars(Orphans) /\ WF_vars(Script)
                 /\ WF_vars(NoRunRename) /\ WF_vars(Age)

-----------------------------------------------------------------------------
(* Las propiedades. Cada una se corre sola (un .cfg por propiedad).        *)

\* Nada entra sin click: cada constancia tiene un click aplicado
NoApplyWithoutClick == applied = Cardinality({i \in Ids : appr[i].st = "aplicada"})

\* Una firma no se aplica dos veces: a lo sumo una constancia por click
NoDoubleApply == applied <= Cardinality({i \in Ids : appr[i].st # "none"})

\* Un click gastado esta en un pedido vigente (o el guion ya lo uso): nunca gastado sin efecto
NoSpentClickLost ==
  \A i \in Ids : appr[i].st = "usada" => (pedido.st = "vigente" /\ pedido.a = i)

\* Un click libre sirve para lo que hoy se pide
NoStaleClick == \A i \in Ids : appr[i].st = "libre" => appr[i].v = ver

\* Un click sin usar tiene una sesion viva que lo puede usar
NoOrphanClick == ~alive => \A i \in Ids : appr[i].st \notin {"libre", "usada"}

\* Lo de main (#2916): un click gastado sin efecto queda anotado o dicho en el momento (H1, H2)
LostClickRecorded ==
  \A i \in Ids : (appr[i].st = "usada" /\ ~(pedido.st = "vigente" /\ pedido.a = i)) => i \in rec \cup told

\* Un click que no va a firmar nada: gastado sin pedido (H1, H2), libre de una pregunta vieja (H3), o de una sesion
\* cerrada (H4). Si la firma salio con otro click, no hay perdida.
Lost(i) ==
  /\ applied = 0 /\ i \notin told
  /\ \/ appr[i].st = "usada" /\ ~(pedido.st = "vigente" /\ pedido.a = i)
     \/ appr[i].st = "libre" /\ appr[i].v # ver
     \/ ~alive /\ appr[i].st \in {"libre", "usada"}

\* Un click gastado de una sesion cerrada, sin firma, esta anotado o dicho (nadie mas lo va a decir: H4 mira solo los
\* clicks sin usar)
ClosedSpentClickKnown ==
  (~alive /\ applied = 0) => \A i \in Ids : appr[i].st = "usada" => i \in told

\* Liveness (con FairSpec): todo click perdido termina dicho a la persona
LostClickTold == \A i \in Ids : Lost(i) ~> (i \in told \/ applied > 0)
=============================================================================
