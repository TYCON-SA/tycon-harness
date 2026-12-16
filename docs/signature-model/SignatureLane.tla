---------------------------- MODULE SignatureLane ----------------------------
(***************************************************************************)
(* El carril (`marker.js adhoc set`) cuando lo pide una sesion y la        *)
(* coordinadora pasa la lista de firmas con owner-next. Un solo pedido.    *)
(*                                                                         *)
(*   la sesion pide el carril -> el freno lo niega y anota el renglon ->   *)
(*   owner-next (viaQueAnda) decide: "firmala vos" (delegable) o el cuadro *)
(*   del dueno -> la coordinadora corre el comando con --for-session, o el *)
(*   dueno hace click -> exigir() firma y CIERRA el renglon -> el guion    *)
(*   (marker-adhoc.js) declara el carril, salvo que su ultimo control lo   *)
(*   niegue: "pasar el tope lo aprueba solo el click de la persona".       *)
(*                                                                         *)
(* over: el pedido pasa el tope de archivos (maxFiles mayor que el tope).  *)
(* preDeny: el freno no deja abrirlo por delegacion por otra razon         *)
(* (riesgo alto, sin lista): lo miden igual owner-next y el freno (T-1287).*)
(***************************************************************************)
EXTENDS Naturals

CONSTANTS Suspended,   \* rige el modo suspendido del perfil: el freno consulta la delegacion aun en las firmas de
                       \* solo click del dueno (owner-window.js `clickDelegable`); sin el, `adhoc-lane:sobre-cupo` no se delega
          FixRouting,  \* owner-next manda al dueno lo que el guion no acepta por delegacion (pasar el tope)
          FixOrder,    \* el ultimo control del guion corre antes de que exigir() cierre el renglon
          MaxTries     \* cuantas veces la coordinadora corre el comando delegado

VARIABLES over, preDeny,
          row,      \* el renglon de la lista: none | open | gone
          route,    \* lo que dijo owner-next la ultima vez: none | delegable | cuadro
          shownTo,  \* el cuadro de la firma le llego al dueno
          lane,     \* el carril quedo declarado: none | open
          via,      \* por donde vino la firma que lo declaro: none | click | delegacion
          decided,  \* el dueno contesto "No"
          tries

vars == <<over, preDeny, row, route, shownTo, lane, via, decided, tries>>

TypeOK ==
  /\ over \in BOOLEAN /\ preDeny \in BOOLEAN
  /\ row \in {"none", "open", "gone"} /\ route \in {"none", "delegable", "cuadro"}
  /\ shownTo \in BOOLEAN /\ lane \in {"none", "open"} /\ via \in {"none", "click", "delegacion"}
  /\ decided \in BOOLEAN /\ tries \in 0..MaxTries

Init ==
  /\ over \in BOOLEAN /\ preDeny \in BOOLEAN
  /\ row = "none" /\ route = "none" /\ shownTo = FALSE /\ lane = "none" /\ via = "none"
  /\ decided = FALSE /\ tries = 0

\* la delegacion acepta la firma de este pedido: el carril comun se delega (riesgo bajo); pasar el tope, solo con el
\* modo suspendido
ProfileDelegates == IF over THEN Suspended ELSE TRUE

\* lo que acepta el guion por delegacion: nunca pasar el tope (marker-adhoc.js, tras exigir)
ScriptAcceptsDelegation == ~over

\* la sesion pide el carril: el freno lo niega y anotarFirma deja el renglon
Ask ==
  /\ row = "none" /\ lane = "none" /\ ~decided
  /\ row' = "open"
  /\ UNCHANGED <<over, preDeny, route, shownTo, lane, via, decided, tries>>

\* owner-next de la coordinadora (viaQueAnda): delegable si el perfil la delega y deUnaPersona no la frena. Hoy
\* deUnaPersona mide el sobre cupo "sin el tope" (T-1287): no mira lo que el guion acepta despues.
OwnerNext ==
  /\ row = "open" /\ route = "none"
  /\ LET deleg == ProfileDelegates /\ ~preDeny /\ (FixRouting => ScriptAcceptsDelegation)
     IN /\ route' = IF deleg THEN "delegable" ELSE "cuadro"
        /\ shownTo' = (shownTo \/ ~deleg)
  /\ UNCHANGED <<over, preDeny, row, lane, via, decided, tries>>

\* la coordinadora corre el comando delegado con --for-session. El freno (decidir) mide lo mismo que owner-next: si no
\* lo deja por delegacion, arma el cuadro en la pestana de la coordinadora y el renglon queda (le llega al dueno).
\* Si lo deja, exigir() firma por delegacion y CIERRA el renglon (firmar con su clave); despues el guion corre su ultimo
\* control. Con FixOrder ese control va antes de cerrar: el renglon queda y owner-next lo vuelve a pasar.
CoordRun ==
  /\ row = "open" /\ route = "delegable" /\ tries < MaxTries
  /\ tries' = tries + 1
  /\ IF ~ProfileDelegates \/ preDeny
       THEN /\ shownTo' = TRUE /\ route' = "cuadro"
            /\ UNCHANGED <<row, lane, via>>
     ELSE IF ScriptAcceptsDelegation
       THEN /\ row' = "gone" /\ lane' = "open" /\ via' = "delegacion"
            /\ UNCHANGED <<shownTo, route>>
     ELSE IF FixOrder
       THEN /\ route' = "none"   \* el guion lo niega sin cerrar: queda para el proximo owner-next
            /\ UNCHANGED <<row, lane, via, shownTo>>
       ELSE /\ row' = "gone"     \* T-1335: exigir cerro el renglon, el guion no declaro nada
            /\ UNCHANGED <<lane, via, shownTo, route>>
  /\ UNCHANGED <<over, preDeny, decided>>

\* el dueno contesta el cuadro: "Si" firma por click (pasar el tope se acepta), "No" cierra sin carril
OwnerYes ==
  /\ row = "open" /\ shownTo
  /\ row' = "gone" /\ lane' = "open" /\ via' = "click"
  /\ UNCHANGED <<over, preDeny, route, shownTo, decided, tries>>

OwnerNo ==
  /\ row = "open" /\ shownTo
  /\ row' = "gone" /\ decided' = TRUE
  /\ UNCHANGED <<over, preDeny, route, shownTo, lane, via, tries>>

Next == Ask \/ OwnerNext \/ CoordRun \/ OwnerYes \/ OwnerNo

Spec == Init /\ [][Next]_vars
\* la coordinadora pasa la lista y corre lo que se le da; el dueno puede no contestar nunca (no hay WF de OwnerYes/No)
FairSpec == Spec /\ WF_vars(Ask) /\ WF_vars(OwnerNext) /\ WF_vars(CoordRun)

-----------------------------------------------------------------------------
\* Ningun renglon desaparece sin decision: si se fue, o se declaro el carril o el dueno dijo que no
NoRowVanishes == row = "gone" => (lane = "open" \/ decided)

\* Pasar el tope lo elige solo el click del dueno
OverCapOnlyByClick == (lane = "open" /\ over) => via = "click"

\* Lo que owner-next da como delegable, el guion lo acepta por delegacion
OwnerNextAgrees == route = "delegable" => ScriptAcceptsDelegation \/ preDeny \/ ~ProfileDelegates

\* Liveness (con FairSpec): toda firma que el freno pide al dueno le llega como cuadro, o se resuelve
RowReachesOwner == (row = "open") ~> (shownTo \/ row = "gone")
=============================================================================
