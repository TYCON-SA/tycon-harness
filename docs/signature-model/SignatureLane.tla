---------------------------- MODULE SignatureLane ----------------------------
(***************************************************************************)
(* El carril (`marker.js adhoc set`) cuando lo pide una sesion y la        *)
(* coordinadora pasa la lista de firmas con owner-next. Un solo pedido.    *)
(*                                                                         *)
(*   la sesion pide el carril -> el freno lo niega y anota el renglon ->   *)
(*   owner-next (viaQueAnda) decide: "firmala vos" (delegable) o el cuadro *)
(*   del dueno -> la coordinadora corre el comando con --for-session, o el *)
(*   dueno hace click -> el guion corre su control previo (`antes`) con el *)
(*   pedido sin gastar -> exigir() firma y cierra el renglon -> el guion   *)
(*   declara el carril -> la sesion escribe los archivos de la lista, y el *)
(*   freno de escribir (story-gate.js) mira el carril otra vez.            *)
(*                                                                         *)
(* over: el pedido pasa el tope de archivos (maxFiles mayor que el tope).  *)
(* halves: las dos mitades de pasar el tope por delegacion (who-signs.js   *)
(* `sobreCupoDeUnaPersona`): el perfil nombra la firma y la lista cae en   *)
(* los repos del arnes. owner-next, el freno y el guion la miden igual.    *)
(* preDeny: el freno no deja abrirlo por delegacion por otra razon: lo     *)
(* miden igual owner-next y el freno.                                      *)
(* scriptDeny: el control previo del guion lo niega por delegacion por    *)
(* algo que owner-next no mide: el aviso a la persona que no sale, una     *)
(* ampliacion que saca entradas, otro carril delegado en el repo.          *)
(* risky: la lista nombra una ruta de riesgo alto en un repo del arnes.    *)
(* owner-next y el guion la dejan abrir por delegacion (decision 98); el   *)
(* freno de escribir la deja escribir a un carril delegado solo si el modo *)
(* suspendido rige en ese repo y cubre esa regla (story-gate-io.js         *)
(* `suspensionDelCarrilDelegado`). risky es el caso sin esa cobertura.     *)
(***************************************************************************)
EXTENDS Naturals

CONSTANTS FixAsk,      \* owner-next pregunta lo mismo que el freno de escribir (la suspension que cubre el riesgo)
          FixAfter,    \* lo que el guion le nego a la coordinadora pasa al dueno en la vuelta siguiente
          MaxTries     \* cuantas veces la coordinadora corre el comando delegado

VARIABLES over, halves, preDeny, scriptDeny, risky,
          row,      \* el renglon de la lista: none | open | gone
          route,    \* lo que dijo owner-next la ultima vez: none | delegable | cuadro
          shownTo,  \* el cuadro de la firma le llego al dueno
          lane,     \* el carril quedo declarado: none | open
          via,      \* por donde vino la firma que lo declaro: none | click | delegacion
          wrote,    \* la sesion escribio la lista con el carril
          denied,   \* el guion ya le nego la firma a la coordinadora
          decided,  \* el dueno contesto "No"
          tries

vars == <<over, halves, preDeny, scriptDeny, risky, row, route, shownTo, lane, via, wrote, denied, decided, tries>>

TypeOK ==
  /\ over \in BOOLEAN /\ halves \in BOOLEAN /\ preDeny \in BOOLEAN
  /\ scriptDeny \in BOOLEAN /\ risky \in BOOLEAN
  /\ row \in {"none", "open", "gone"} /\ route \in {"none", "delegable", "cuadro"}
  /\ shownTo \in BOOLEAN /\ lane \in {"none", "open"} /\ via \in {"none", "click", "delegacion"}
  /\ wrote \in BOOLEAN /\ denied \in BOOLEAN /\ decided \in BOOLEAN /\ tries \in 0..MaxTries

Init ==
  /\ over \in BOOLEAN /\ halves \in BOOLEAN /\ preDeny \in BOOLEAN
  /\ scriptDeny \in BOOLEAN /\ risky \in BOOLEAN
  /\ row = "none" /\ route = "none" /\ shownTo = FALSE /\ lane = "none" /\ via = "none"
  /\ wrote = FALSE /\ denied = FALSE /\ decided = FALSE /\ tries = 0

\* lo que owner-next y el freno dejan firmar por delegacion (who-signs.js `decide`): pasar el tope, solo con las dos
\* mitades, medidas antes que la suspension; lo demas, si nada lo frena. Con FixAsk, tampoco lo que el freno de escribir
\* va a frenar; con FixAfter, tampoco lo que el guion ya nego
Delegable ==
  /\ (~over \/ halves) /\ ~preDeny
  /\ FixAsk => ~risky
  /\ FixAfter => ~denied

\* la sesion pide el carril: el freno lo niega y anotarFirma deja el renglon
Ask ==
  /\ row = "none" /\ lane = "none" /\ ~decided /\ ~wrote
  /\ row' = "open"
  /\ UNCHANGED <<over, halves, preDeny, scriptDeny, risky, route, shownTo, lane, via, wrote, denied, decided, tries>>

\* owner-next de la coordinadora (viaQueAnda): delegable si el lugar unico la delega; si no, el cuadro del dueno
OwnerNext ==
  /\ row = "open" /\ route = "none"
  /\ route' = IF Delegable THEN "delegable" ELSE "cuadro"
  /\ shownTo' = (shownTo \/ ~Delegable)
  /\ UNCHANGED <<over, halves, preDeny, scriptDeny, risky, row, lane, via, wrote, denied, decided, tries>>

\* la coordinadora corre el comando delegado con --for-session. El freno lo deja (mide lo mismo que owner-next) y el
\* guion corre su control previo con el pedido sin gastar (owner-window.js `consumirPedido`). Si lo niega, el renglon
\* queda para el proximo owner-next; si no, exigir() firma por delegacion, cierra el renglon y el guion declara
CoordRun ==
  /\ row = "open" /\ route = "delegable" /\ tries < MaxTries
  /\ tries' = tries + 1
  /\ IF scriptDeny
       THEN /\ route' = "none" /\ denied' = TRUE
            /\ UNCHANGED <<row, lane, via, shownTo>>
       ELSE /\ row' = "gone" /\ lane' = "open" /\ via' = "delegacion"
            /\ UNCHANGED <<shownTo, route, denied>>
  /\ UNCHANGED <<over, halves, preDeny, scriptDeny, risky, wrote, decided>>

\* el dueno contesta el cuadro: "Si" firma por click (pasar el tope se acepta), "No" cierra sin carril
OwnerYes ==
  /\ row = "open" /\ shownTo
  /\ row' = "gone" /\ lane' = "open" /\ via' = "click"
  /\ UNCHANGED <<over, halves, preDeny, scriptDeny, risky, route, shownTo, wrote, denied, decided, tries>>

OwnerNo ==
  /\ row = "open" /\ shownTo
  /\ row' = "gone" /\ decided' = TRUE
  /\ UNCHANGED <<over, halves, preDeny, scriptDeny, risky, route, shownTo, lane, via, wrote, denied, tries>>

\* la sesion escribe la lista. El freno de escribir no deja que un carril delegado escriba una ruta de riesgo alto sin
\* la suspension que la cubre (story-gate.js `adhoc-high-risk`): la sesion pide el carril otra vez, con su renglon nuevo
Write ==
  /\ lane = "open" /\ ~wrote
  /\ IF via = "delegacion" /\ risky
       THEN /\ lane' = "none" /\ via' = "none" /\ row' = "open" /\ route' = "none"
            /\ UNCHANGED <<wrote>>
       ELSE /\ wrote' = TRUE
            /\ UNCHANGED <<lane, via, row, route>>
  /\ UNCHANGED <<over, halves, preDeny, scriptDeny, risky, shownTo, denied, decided, tries>>

Next == Ask \/ OwnerNext \/ CoordRun \/ OwnerYes \/ OwnerNo \/ Write

Spec == Init /\ [][Next]_vars
\* la coordinadora pasa la lista y corre lo que se le da, y la sesion escribe; el dueno puede no contestar nunca
FairSpec == Spec /\ WF_vars(Ask) /\ WF_vars(OwnerNext) /\ WF_vars(CoordRun) /\ WF_vars(Write)

-----------------------------------------------------------------------------
\* Ningun renglon desaparece sin decision: si se fue, se declaro el carril, se escribio o el dueno dijo que no
NoRowVanishes == row = "gone" => (lane = "open" \/ decided \/ wrote)

\* Pasar el tope por delegacion, solo con las dos mitades; sin ellas, por el click del dueno
OverCapNeedsHalves == (lane = "open" /\ over /\ via = "delegacion") => halves

\* Lo que owner-next da como delegable, el guion lo acepta en pasar el tope
OwnerNextAgrees == (route = "delegable" /\ over) => halves

\* Liveness (con FairSpec): toda firma que se pide termina escrita, contestada por el dueno, o en su cuadro
RowReachesOwner == (row = "open") ~> (shownTo \/ wrote \/ decided)
=============================================================================
