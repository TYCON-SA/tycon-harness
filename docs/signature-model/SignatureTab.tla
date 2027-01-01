----------------------------- MODULE SignatureTab -----------------------------
(***************************************************************************)
(* La firma de un cambio de control con dos pestanas (T-2482): la de la     *)
(* sesion que la pidio ("ses") y la de la coordinadora ("coord"), que       *)
(* muestra el cuadro. Lo que mira: en que pestana se dio el click y en cual *)
(* se completa, Claude Code que niega el comando despues de que el freno    *)
(* gasto el click, y el "No" de la persona despues de un "Si" sin usar.     *)
(*                                                                          *)
(* El camino de una sola pestana, con sus vencimientos, sus cierres y sus   *)
(* avisos, es SignatureToday: aca no se repite.                             *)
(***************************************************************************)
EXTENDS Naturals, FiniteSets

CONSTANTS NClicks,     \* cuantos clicks puede dar la persona en la corrida
          TabRule,     \* TRUE: un click firma solo en la pestana donde se dio (owner-approvals.js `buscarEnLaSesion`)
          NoVoids      \* TRUE: un "No" anula todo "Si" anterior (signature-list.js `rechazar`)

Ids  == 1..NClicks
Tabs == {"coord", "ses"}

VARIABLES appr,     \* los clicks: st none|libre|usada|perdida|aplicada, en que pestana, y si ya volvio una vez
          req,      \* el pedido que escribio el freno en cada pestana: el click que gasto (0: ninguno) y si corre o lo negaron
          applied,  \* las constancias escritas: con que click y en que pestana
          voided,   \* los clicks dados antes de un "No" de la persona
          late      \* los clicks que el freno acepto despues de ese "No"

vars == <<appr, req, applied, voided, late>>

NoReq == [click |-> 0, st |-> "none"]

TypeOK ==
  /\ appr \in [Ids -> [st : {"none", "libre", "usada", "perdida", "aplicada"}, tab : Tabs, ret : BOOLEAN]]
  /\ req \in [Tabs -> [click : 0..NClicks, st : {"none", "vigente", "negado"}]]
  /\ applied \subseteq [click : Ids, tab : Tabs]
  /\ voided \subseteq Ids /\ late \subseteq Ids

Init ==
  /\ appr = [i \in Ids |-> [st |-> "none", tab |-> "coord", ret |-> FALSE]]
  /\ req = [t \in Tabs |-> NoReq]
  /\ applied = {} /\ voided = {} /\ late = {}

\* La persona contesta "Si, aprobar" en el cuadro de una pestana
Click(i, t) ==
  /\ appr[i].st = "none"
  /\ appr' = [appr EXCEPT ![i] = [st |-> "libre", tab |-> t, ret |-> FALSE]]
  /\ UNCHANGED <<req, applied, voided, late>>

\* vencerPedidos: un comando de la pestana cierra su pedido sin usar y devuelve el click, una sola vez
Back(ap, t) ==
  LET k == req[t].click IN
  IF k = 0 THEN ap
  ELSE IF ap[k].ret THEN [ap EXCEPT ![k].st = "perdida"]
  ELSE [ap EXCEPT ![k] = [@ EXCEPT !.st = "libre", !.ret = TRUE]]

\* Que click le acepta el freno a la pestana t. Hoy, el de la coordinadora le sirve tambien a la sesion que pidio la firma
Accepts(t, i) ==
  /\ appr[i].tab = t \/ (~TabRule /\ t = "ses" /\ appr[i].tab = "coord")
  /\ ~(NoVoids /\ i \in voided)

\* La pestana t corre el comando de la firma: el freno cierra lo viejo, gasta un click y escribe el pedido
Sign(t) ==
  /\ req[t].st # "vigente"
  /\ LET a1 == Back(appr, t) IN
     \E i \in Ids :
       /\ a1[i].st = "libre" /\ Accepts(t, i)
       /\ appr' = [a1 EXCEPT ![i].st = "usada"]
       /\ req' = [req EXCEPT ![t] = [click |-> i, st |-> "vigente"]]
       /\ late' = IF i \in voided THEN late \cup {i} ELSE late
  /\ UNCHANGED <<applied, voided>>

\* Claude Code niega el comando despues de que el freno gasto el click: el guion no corre
ClaudeDenies(t) ==
  /\ req[t].st = "vigente"
  /\ req' = [req EXCEPT ![t].st = "negado"]
  /\ UNCHANGED <<appr, applied, voided, late>>

\* Otro comando cualquiera de la pestana, despues de la negativa
OtherCommand(t) ==
  /\ req[t].st = "negado"
  /\ appr' = Back(appr, t) /\ req' = [req EXCEPT ![t] = NoReq]
  /\ UNCHANGED <<applied, voided, late>>

\* El guion consume el pedido y escribe la constancia
Script(t) ==
  /\ req[t].st = "vigente"
  /\ applied' = applied \cup {[click |-> req[t].click, tab |-> t]}
  /\ appr' = [appr EXCEPT ![req[t].click].st = "aplicada"]
  /\ req' = [req EXCEPT ![t] = NoReq]
  /\ UNCHANGED <<voided, late>>

\* La persona dice que no, y la coordinadora corre owner-reject: es un comando de su pestana, asi que su pedido sin usar ya
\* se cerro. Lo que se este firmando en ese instante en la otra pestana ya paso el freno
SaysNo ==
  /\ req["coord"].st = "none"
  /\ voided' = voided \cup {i \in Ids : appr[i].st \in {"libre", "usada"}}
  /\ UNCHANGED <<appr, req, applied, late>>

Next ==
  \/ \E i \in Ids, t \in Tabs : Click(i, t)
  \/ \E t \in Tabs : Sign(t) \/ ClaudeDenies(t) \/ OtherCommand(t) \/ Script(t)
  \/ SaysNo

Spec == Init /\ [][Next]_vars

-----------------------------------------------------------------------------
(* Las propiedades. Cada una se corre sola (un .cfg por propiedad).        *)

\* Nada entra sin click: cada constancia tiene un click aplicado
NoApplyWithoutClick == \A r \in applied : appr[r.click].st = "aplicada"

\* Un click firma una sola vez
NoDoubleApply == \A r, q \in applied : r.click = q.click => r = q

\* Una firma se completa solo en la pestana donde la persona hizo el click
OnlyWhereClicked == \A r \in applied : appr[r.click].tab = r.tab

\* Despues de un "No", el freno no acepta ningun click de antes
NoStopsTheClick == late = {}
=============================================================================
