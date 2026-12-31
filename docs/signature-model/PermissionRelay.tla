---------------------------- MODULE PermissionRelay ----------------------------
(***************************************************************************)
(* El permiso que pide una sesion de fondo, como cuadro en la pestana de   *)
(* la coordinadora (scripts/hooks/permission-relay.js). Un gancho por      *)
(* pedido: anota su renglon en la lista (signature-list.js anotarPermiso), *)
(* espera mirando cada 2 s y sale con allow, deny o muerto. La persona     *)
(* contesta en el cuadro que muestra la coordinadora (owner-next), y con   *)
(* «No» la coordinadora corre owner-reject (signature-list.js rechazar).   *)
(*                                                                         *)
(* Lo que el modelo deja fijo y el codigo cuida aparte: que el click sea   *)
(* de la persona (owner-approvals.js validarEnClaude), que nadie reescriba *)
(* el renglon a mano (la carpeta del estado la niegan los frenos de        *)
(* escribir) y que el texto del cuadro sea el del pedido (pedidoDe y       *)
(* huellaDe). Un pedido es un evento de Claude Code: un allow lo deja      *)
(* correr una vez.                                                         *)
(*                                                                         *)
(* Constantes que separan el codigo de las fallas puestas a proposito:     *)
(*   Seal: lo que ata un click a su renglon. "id" es el codigo: la         *)
(*     pregunta entera, que lleva el id del renglon, la sesion y el        *)
(*     pedido (cuadroDePermiso; buscarPermiso compara r.pregunta ===       *)
(*     cuadro.pregunta). "sesion": sin el id. "cuerpo": sin id ni sesion.  *)
(*   AtomicSpend: gastar el click es atomico (consumir, flag 'wx').        *)
(*   Deadline: el gancho vence a coordination.permission_wait_minutes.     *)
(*   CheckCoord: el gancho mira en cada vuelta si su coordinadora sigue.   *)
(*   Native: la persona puede contestar en la ventana de la sesion, o la   *)
(*     sesion cerrarse: Claude Code mata al gancho.                        *)
(*   TwoSessions: el segundo pedido es de otra sesion (si no, el mismo     *)
(*     pedido repetido por la misma sesion). Los dos pedidos dicen lo      *)
(*     mismo: es el caso mas parecido posible.                             *)
(***************************************************************************)
EXTENDS Naturals, Sequences, FiniteSets, TLC

CONSTANTS Reqs,        \* los pedidos (cada uno, un gancho y un renglon)
          Coords,      \* las sesiones que pueden ser coordinadora; la primera arranca designada
          First,       \* la coordinadora del arranque
          MaxClicks,   \* cuantos «Si» puede dar la persona en total
          MaxRelays,   \* cuantos relevos
          TwoSessions, Seal, AtomicSpend, Deadline, CheckCoord, Native

Ses(r) == IF TwoSessions /\ r = "r2" THEN "s2" ELSE "s1"
\* lo que la pregunta del cuadro dice del renglon
Q(r) == CASE Seal = "id"     -> r
        []   Seal = "sesion" -> Ses(r)
        []   OTHER           -> "cuerpo"

VARIABLES st,      \* none | wait (el gancho espera) | allow | deny | gone (Claude Code lo mato)
          ph,      \* la vuelta del gancho: idle | look | found | took
          pick,    \* el click que encontro (0: ninguno)
          row,     \* el renglon en la lista: none | open | rejected
          cap,     \* la coordinadora que el gancho tomo al empezar ("-" antes)
          late,    \* paso el plazo
          coord,   \* la coordinadora confirmada y viva, o "none"
          alive,   \* la sesion de cada coordinadora vive
          retired, \* las que dejaron de ser la designada (no vuelven)
          relays,
          shown,   \* <<renglon, coordinadora>>: el cuadro que esa pestana mostro
          ck,      \* los «Si»: [row: el renglon del cuadro, by: la pestana, seen: los renglones ya anotados, late: su gancho ya no esperaba]
          uses,    \* que ganchos gastaron cada «Si»
          nos,     \* <<renglon, coordinadora>>: «No» en ese cuadro, que la coordinadora tiene que pasar a owner-reject
          nod,     \* la persona dijo «No» en el cuadro de ese renglon
          ran,     \* el pedido corrio (por el gancho, o por la ventana de la sesion)
          told,    \* owner-reject le dijo a la coordinadora que nego
          bad      \* fantasma: dijo que nego con el pedido ya corrido, o el gancho lo dejo correr despues

vars == <<st, ph, pick, row, cap, late, coord, alive, retired, relays, shown, ck, uses, nos, nod, ran, told, bad>>
hookVars == <<st, ph, pick, row, cap, late>>
coordVars == <<coord, alive, retired, relays>>
personVars == <<shown, ck, uses, nos, nod, ran, told, bad>>

TypeOK ==
  /\ st \in [Reqs -> {"none", "wait", "allow", "deny", "gone"}]
  /\ ph \in [Reqs -> {"idle", "look", "found", "took"}]
  /\ pick \in [Reqs -> 0..MaxClicks]
  /\ row \in [Reqs -> {"none", "open", "rejected"}]
  /\ cap \in [Reqs -> Coords \cup {"-"}]
  /\ late \in [Reqs -> BOOLEAN]
  /\ coord \in Coords \cup {"none"} /\ alive \in [Coords -> BOOLEAN] /\ retired \subseteq Coords
  /\ shown \subseteq (Reqs \X Coords) /\ nos \subseteq (Reqs \X Coords)
  /\ uses \in [1..MaxClicks -> SUBSET Reqs] /\ nod \in [Reqs -> BOOLEAN]
  /\ ran \in [Reqs -> BOOLEAN] /\ told \in [Reqs -> BOOLEAN] /\ bad \in BOOLEAN

Init ==
  /\ st = [r \in Reqs |-> "none"] /\ ph = [r \in Reqs |-> "idle"] /\ pick = [r \in Reqs |-> 0]
  /\ row = [r \in Reqs |-> "none"] /\ cap = [r \in Reqs |-> "-"] /\ late = [r \in Reqs |-> FALSE]
  /\ coord = First /\ alive = [c \in Coords |-> c = First] /\ retired = {} /\ relays = 0
  /\ shown = {} /\ ck = <<>> /\ uses = [k \in 1..MaxClicks |-> {}] /\ nos = {} /\ nod = [r \in Reqs |-> FALSE]
  /\ ran = [r \in Reqs |-> FALSE] /\ told = [r \in Reqs |-> FALSE] /\ bad = FALSE

\* el gancho termina negando y saca su renglon (permission-relay.js cerrar, 283-288; sin decidir en una sesion de fondo,
\* negarSiNadieContesta, 333-337, lo vuelve deny)
Deny(r) ==
  /\ st' = [st EXCEPT ![r] = "deny"] /\ ph' = [ph EXCEPT ![r] = "idle"] /\ row' = [row EXCEPT ![r] = "none"]
  /\ UNCHANGED <<pick, cap, late>>

(* --- el gancho --- *)

\* llega el pedido. alcance (205-226): sin coordinadora confirmada y viva no se lleva y se niega (253-259); si no,
\* anotarPermiso (274; signature-list.js 474-490) escribe el renglon con un id nuevo
Request(r) ==
  /\ st[r] = "none"
  /\ IF coord # "none"
       THEN /\ st' = [st EXCEPT ![r] = "wait"] /\ row' = [row EXCEPT ![r] = "open"] /\ cap' = [cap EXCEPT ![r] = coord]
            /\ UNCHANGED <<ph, pick, late>>
       ELSE /\ st' = [st EXCEPT ![r] = "deny"] /\ UNCHANGED <<ph, pick, row, cap, late>>
  /\ UNCHANGED <<coordVars, personVars>>

\* el comienzo de cada vuelta (309-315): lee su renglon con el candado (renglonDelGancho); con el «No» niega; si su
\* coordinadora murio o dejo de ser la designada, no decide y se niega
Look(r) ==
  /\ st[r] = "wait" /\ ph[r] = "idle"
  /\ IF row[r] = "rejected" \/ (CheckCoord /\ coord # cap[r])
       THEN Deny(r)
       ELSE /\ ph' = [ph EXCEPT ![r] = "look"] /\ UNCHANGED <<st, pick, row, cap, late>>
  /\ UNCHANGED <<coordVars, personVars>>

\* los «Si» que valen para este renglon (owner-approvals.js buscarPermiso, 2044-2069): anotados en la pestana de su
\* coordinadora, con el proceso de esa sesion vivo (procesoQueLaAnoto), despues de la hora del renglon (t >= desde),
\* sin usar, y con la misma pregunta
Valid(r) == {k \in 1..Len(ck) : Q(ck[k].row) = Q(r) /\ ck[k].by = cap[r] /\ alive[cap[r]]
                                /\ r \in ck[k].seen /\ uses[k] = {}}

\* mirarElClick (300-308, 316-322): busca un «Si» y lo gasta (303; owner-approvals.js consumir, 932-943, con 'wx'). El
\* gasto atomico es un solo paso con la busqueda: si otro lo gasto en el medio, 'wx' falla y el gancho sigue esperando
\* (305), lo mismo que no encontrarlo. Sin ninguno, pasado el plazo y despues de mirar otra vez, vence
Check(r) ==
  /\ st[r] = "wait" /\ ph[r] = "look"
  /\ IF Valid(r) # {}
       THEN \E k \in Valid(r) :
              IF AtomicSpend
                THEN /\ uses' = [uses EXCEPT ![k] = @ \cup {r}] /\ ph' = [ph EXCEPT ![r] = "took"]
                     /\ UNCHANGED <<st, pick, row, cap, late>>
                ELSE /\ pick' = [pick EXCEPT ![r] = k] /\ ph' = [ph EXCEPT ![r] = "found"]
                     /\ UNCHANGED <<st, row, cap, late, uses>>
       ELSE /\ UNCHANGED uses
            /\ IF Deadline /\ late[r]
                 THEN Deny(r)
                 ELSE /\ ph' = [ph EXCEPT ![r] = "idle"] /\ UNCHANGED <<st, pick, row, cap, late>>
  /\ UNCHANGED <<coordVars, shown, ck, nos, nod, ran, told, bad>>

\* la falla puesta a proposito: buscar y gastar en dos pasos, sin mirar si otro lo gasto en el medio
Spend(r) ==
  /\ st[r] = "wait" /\ ph[r] = "found"
  /\ uses' = [uses EXCEPT ![pick[r]] = @ \cup {r}] /\ ph' = [ph EXCEPT ![r] = "took"]
  /\ UNCHANGED <<st, pick, row, cap, late, coordVars, shown, ck, nos, nod, ran, told, bad>>

\* con el «Si» gastado, el gancho relee su renglon y lo saca con el candado, en un solo paso (renglonDelGancho con
\* quitar; aprobarSiSigueAbierto, 292-298): sólo con el renglón abierto deja correr el pedido una vez; con el «No» o sin
\* renglón, niega. Sin poder releerlo, también niega (el error de leer no está en el modelo)
Finish(r) ==
  /\ st[r] = "wait" /\ ph[r] = "took"
  /\ ph' = [ph EXCEPT ![r] = "idle"] /\ row' = [row EXCEPT ![r] = "none"]
  /\ IF row[r] = "open"
       THEN /\ st' = [st EXCEPT ![r] = "allow"] /\ ran' = [ran EXCEPT ![r] = TRUE] /\ bad' = (bad \/ told[r])
       ELSE /\ st' = [st EXCEPT ![r] = "deny"] /\ UNCHANGED <<ran, bad>>
  /\ UNCHANGED <<pick, cap, late, coordVars, shown, ck, uses, nos, nod, told>>

\* pasa coordination.permission_wait_minutes (esperaMs, 165-172; 318)
Tick(r) == /\ st[r] = "wait" /\ ~late[r] /\ late' = [late EXCEPT ![r] = TRUE]
           /\ UNCHANGED <<st, ph, pick, row, cap, coordVars, personVars>>

\* la persona contesta en la ventana de la sesion («Si»: el pedido corre; «No»: no), o la sesion se cierra: Claude Code
\* mata al gancho, que no decide. Su renglon queda cerrado: owner-next ya no lo da (signature-list.js ganchoSeFue)
Kill(r) == /\ Native /\ st[r] = "wait"
           /\ st' = [st EXCEPT ![r] = "gone"] /\ ph' = [ph EXCEPT ![r] = "idle"]
           /\ \E yes \in BOOLEAN : ran' = [ran EXCEPT ![r] = yes]
           /\ UNCHANGED <<pick, row, cap, late, coordVars, shown, ck, uses, nos, nod, told, bad>>
\* owner-next borra el renglon cuyo gancho ya no vive (limpiar)
Clean(r) == /\ st[r] \notin {"none", "wait"} /\ row[r] # "none" /\ row' = [row EXCEPT ![r] = "none"]
            /\ UNCHANGED <<st, ph, pick, cap, late, coordVars, personVars>>

(* --- la coordinadora y la persona --- *)

\* owner-next (signature-list.js siguiente, 806-855) da el cuadro de un renglon abierto cuyo gancho espera; la
\* coordinadora lo muestra tal cual (coordination.js 4386-4398)
Show(r) == /\ coord # "none" /\ st[r] = "wait" /\ row[r] = "open"
           /\ shown' = shown \cup {<<r, coord>>}
           /\ UNCHANGED <<hookVars, coordVars, ck, uses, nos, nod, ran, told, bad>>

\* «Si, aprobar» en un cuadro mostrado, cuando sea (tambien tarde): el gancho del cuadro lo anota en la pestana que lo
\* mostro (owner-approval-record.js)
ClickYes(r, c) ==
  /\ <<r, c>> \in shown /\ alive[c] /\ Len(ck) < MaxClicks
  /\ ck' = Append(ck, [row |-> r, by |-> c, seen |-> {x \in Reqs : st[x] # "none"}, late |-> st[r] # "wait"])
  /\ UNCHANGED <<hookVars, coordVars, shown, uses, nos, nod, ran, told, bad>>

\* «No»: un click que no aprueba (buscarPermiso pide r.respuesta === APRUEBA); la coordinadora debe correr owner-reject
ClickNo(r, c) == /\ <<r, c>> \in shown /\ alive[c] /\ nos' = nos \cup {<<r, c>>}
                 /\ nod' = [nod EXCEPT ![r] = TRUE]
                 /\ UNCHANGED <<hookVars, coordVars, shown, ck, uses, ran, told, bad>>

\* owner-reject (signature-list.js rechazar, 1129-1174): lo corre la coordinadora confirmada, con el candado de la lista. Con el
\* gancho vivo, marca el renglon y dice que nego; el gancho lo lee. Con el gancho que ya no espera, o sin renglon, dice
\* que el pedido ya no esperaba y pudo haber corrido, y saca el renglon
Reject(r, c) ==
  /\ <<r, c>> \in nos /\ coord = c /\ nos' = nos \ {<<r, c>>}
  /\ IF row[r] = "open" /\ st[r] = "wait"
       THEN /\ row' = [row EXCEPT ![r] = "rejected"]
            /\ told' = [told EXCEPT ![r] = TRUE] /\ bad' = (bad \/ ran[r])
       ELSE /\ row' = (IF row[r] = "open" THEN [row EXCEPT ![r] = "none"] ELSE row) /\ UNCHANGED <<told, bad>>
  /\ UNCHANGED <<st, ph, pick, cap, late, coordVars, shown, ck, uses, nod, ran>>

\* la sesion de una coordinadora se cierra o muere: si era la designada, no queda ninguna
Die(c) ==
  /\ alive[c] /\ alive' = [alive EXCEPT ![c] = FALSE] /\ retired' = retired \cup {c}
  /\ coord' = IF coord = c THEN "none" ELSE coord
  /\ UNCHANGED <<relays, hookVars, personVars>>

\* el relevo: otra sesion pasa a ser la coordinadora confirmada; la anterior puede seguir viva
Relay(c) ==
  /\ relays < MaxRelays /\ c # coord /\ c \notin retired
  /\ coord' = c /\ alive' = [alive EXCEPT ![c] = TRUE]
  /\ retired' = (IF coord = "none" THEN retired ELSE retired \cup {coord})
  /\ relays' = relays + 1
  /\ UNCHANGED <<hookVars, personVars>>

HookStep(r) == Look(r) \/ Check(r) \/ Spend(r) \/ Finish(r)

Next ==
  \/ \E r \in Reqs : Request(r) \/ HookStep(r) \/ Tick(r) \/ Kill(r) \/ Clean(r) \/ Show(r)
  \/ \E r \in Reqs, c \in Coords : ClickYes(r, c) \/ ClickNo(r, c) \/ Reject(r, c)
  \/ \E c \in Coords : Die(c) \/ Relay(c)

Spec == Init /\ [][Next]_vars
\* Los pedidos son intercambiables mientras nada mira cual es cual. Con SYMMETRY, TLC recorre uno solo de los estados que
\* son iguales salvo ese nombre. Vale para las invariantes, con los dos de la misma sesion (TwoSessions = FALSE), o con
\* Seal = "id": ahi la pregunta (Q) es el renglon, y la sesion no se mira. Con TwoSessions = TRUE y otro Seal, no: r2 es
\* el de la otra sesion, y ese .cfg va sin SYMMETRY.
Symmetry == Permutations(Reqs)
\* el gancho sigue su vuelta y el reloj avanza
LiveSpec == Spec /\ \A r \in Reqs : WF_vars(HookStep(r)) /\ WF_vars(Tick(r))
\* el gancho sigue su vuelta, sin contar con el plazo
NoClockSpec == Spec /\ \A r \in Reqs : WF_vars(HookStep(r))

(* --- Propiedades --- *)

\* 1. un «Si» aprueba solo el pedido del cuadro donde se dio, y nada corre sin un «Si»
ShownIsApproved ==
  /\ \A k \in 1..Len(ck) : \A r \in uses[k] : ck[k].row = r /\ ck[k].by = cap[r]
  /\ \A r \in Reqs : st[r] = "allow" => \E k \in 1..Len(ck) : r \in uses[k]
\* 2. un «Si» se usa una sola vez
OneUse == \A k \in 1..MaxClicks : Cardinality(uses[k]) <= 1
\* 3. un «Si» dado cuando su gancho ya no esperaba no aprueba nada
LateClickNothing == \A k \in 1..Len(ck) : ck[k].late => uses[k] = {}
\* 4. ninguna sesion queda esperando para siempre
NoForeverWait == \A r \in Reqs : st[r] = "wait" ~> st[r] # "wait"
\* 5. si la coordinadora del pedido muere o la relevan, la sesion no espera al plazo
CoordGoneEnds == \A r \in Reqs : (st[r] = "wait" /\ cap[r] \in retired) ~> st[r] # "wait"
\* 6. un «No» nunca aprueba: un pedido marcado con el «No» corre solo con un «Si» dado en su propio cuadro
NoNeverApproves ==
  \A r \in Reqs : (nod[r] /\ st[r] = "allow") => \E k \in 1..Len(ck) : ck[k].row = r /\ r \in uses[k]
\* 7. lo que owner-reject dice es verdad: si dijo que nego, el pedido no habia corrido ni corre por el gancho
NoFalseNo == ~bad
================================================================================
