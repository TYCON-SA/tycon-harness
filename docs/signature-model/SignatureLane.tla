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
(* owner-next y el guion la dejan abrir por delegacion (decision 98), y el *)
(* freno de escribir la deja con la misma medida (adhoc-list.js            *)
(* `delegadoEnElArnes`). risky es lo que cambio despues de abrir: el       *)
(* riesgo no se pudo medir al escribir, o el repo ya no se reconoce.       *)
(* fromPs: en Windows, la sesion lo pide desde la consola PowerShell, que  *)
(* no firma (owner-window-rules.js `powerShellSinComando`). El renglon     *)
(* queda marcado (psMark) y owner-next no da el cuadro: le pide a la       *)
(* sesion que lo repita por la consola Bash (route "repetir"). En Windows  *)
(* el freno no delega. Con FixConsole, el pedido repetido por Bash le saca *)
(* la marca al renglon (signature-list.js `anotarFirma`); sin el arreglo   *)
(* la marca se queda y owner-next pide repetirlo sin fin.                  *)
(***************************************************************************)
EXTENDS Naturals

CONSTANTS FixAsk,      \* owner-next pregunta lo mismo que el freno de escribir (si puede medir el riesgo)
          FixAfter,    \* lo que el guion le nego a la coordinadora pasa al dueno en la vuelta siguiente
          FixConsole,  \* repetido por la consola Bash, el renglon pierde la marca de PowerShell
          MaxTries     \* cuantas veces la coordinadora corre el comando delegado

VARIABLES over, halves, preDeny, scriptDeny, risky, fromPs,
          psMark,   \* el renglon lleva la marca de la consola PowerShell
          row,      \* el renglon de la lista: none | open | gone
          route,    \* lo que dijo owner-next la ultima vez: none | delegable | cuadro | repetir
          shownTo,  \* el cuadro de la firma le llego al dueno
          lane,     \* el carril quedo declarado: none | open
          via,      \* por donde vino la firma que lo declaro: none | click | delegacion
          wrote,    \* la sesion escribio la lista con el carril
          denied,   \* el guion ya le nego la firma a la coordinadora
          decided,  \* el dueno contesto "No"
          tries

vars == <<over, halves, preDeny, scriptDeny, risky, fromPs, psMark, row, route, shownTo, lane, via, wrote, denied, decided, tries>>

TypeOK ==
  /\ over \in BOOLEAN /\ halves \in BOOLEAN /\ preDeny \in BOOLEAN
  /\ scriptDeny \in BOOLEAN /\ risky \in BOOLEAN /\ fromPs \in BOOLEAN /\ psMark \in BOOLEAN
  /\ row \in {"none", "open", "gone"} /\ route \in {"none", "delegable", "cuadro", "repetir"}
  /\ shownTo \in BOOLEAN /\ lane \in {"none", "open"} /\ via \in {"none", "click", "delegacion"}
  /\ wrote \in BOOLEAN /\ denied \in BOOLEAN /\ decided \in BOOLEAN /\ tries \in 0..MaxTries

Init ==
  /\ over \in BOOLEAN /\ halves \in BOOLEAN /\ preDeny \in BOOLEAN
  /\ scriptDeny \in BOOLEAN /\ risky \in BOOLEAN /\ fromPs \in BOOLEAN /\ psMark = FALSE
  /\ row = "none" /\ route = "none" /\ shownTo = FALSE /\ lane = "none" /\ via = "none"
  /\ wrote = FALSE /\ denied = FALSE /\ decided = FALSE /\ tries = 0

\* lo que owner-next y el freno dejan firmar por delegacion (who-signs.js `decide`): pasar el tope, solo con las dos
\* mitades, medidas antes que la suspension; lo demas, si nada lo frena. Con FixAsk, tampoco lo que el freno de escribir
\* va a frenar; con FixAfter, tampoco lo que el guion ya nego
Delegable ==
  /\ (~over \/ halves) /\ ~preDeny
  /\ FixAsk => ~risky
  /\ FixAfter => ~denied

\* la sesion pide el carril: el freno lo niega y anotarFirma deja el renglon, marcado si vino desde PowerShell
Ask ==
  /\ row = "none" /\ lane = "none" /\ ~decided /\ ~wrote
  /\ row' = "open" /\ psMark' = fromPs
  /\ UNCHANGED <<over, halves, preDeny, scriptDeny, risky, fromPs, route, shownTo, lane, via, wrote, denied, decided, tries>>

\* owner-next de la coordinadora (viaQueAnda): el renglon marcado desde PowerShell no lleva cuadro (el click no
\* firmaria): pide repetirlo por la consola Bash. Si no, delegable si el lugar unico la delega; si no, el cuadro del dueno
OwnerNext ==
  /\ row = "open" /\ route = "none"
  /\ route' = IF psMark THEN "repetir" ELSE IF Delegable THEN "delegable" ELSE "cuadro"
  /\ shownTo' = (shownTo \/ (~psMark /\ ~Delegable))
  /\ UNCHANGED <<over, halves, preDeny, scriptDeny, risky, fromPs, psMark, row, lane, via, wrote, denied, decided, tries>>

\* la sesion repite el pedido por la consola Bash, como le dijo owner-next: el freno lo niega con su cuadro y anotarFirma
\* encuentra el mismo renglon abierto. Con FixConsole le saca la marca; sin el arreglo, la deja
RepeatBash ==
  /\ row = "open" /\ route = "repetir"
  /\ route' = "none"
  /\ psMark' = IF FixConsole THEN FALSE ELSE psMark
  /\ UNCHANGED <<over, halves, preDeny, scriptDeny, risky, fromPs, row, shownTo, lane, via, wrote, denied, decided, tries>>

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
  /\ UNCHANGED <<over, halves, preDeny, scriptDeny, risky, fromPs, psMark, wrote, decided>>

\* el dueno contesta el cuadro: "Si" firma por click (pasar el tope se acepta), "No" cierra sin carril
OwnerYes ==
  /\ row = "open" /\ shownTo
  /\ row' = "gone" /\ lane' = "open" /\ via' = "click"
  /\ UNCHANGED <<over, halves, preDeny, scriptDeny, risky, fromPs, psMark, route, shownTo, wrote, denied, decided, tries>>

OwnerNo ==
  /\ row = "open" /\ shownTo
  /\ row' = "gone" /\ decided' = TRUE
  /\ UNCHANGED <<over, halves, preDeny, scriptDeny, risky, fromPs, psMark, route, shownTo, lane, via, wrote, denied, tries>>

\* la sesion escribe la lista. El freno de escribir no deja que un carril delegado escriba una ruta de riesgo alto que
\* no pudo medir (story-gate.js `adhoc-high-risk`): la sesion pide el carril otra vez, con su renglon nuevo
Write ==
  /\ lane = "open" /\ ~wrote
  /\ IF via = "delegacion" /\ risky
       THEN /\ lane' = "none" /\ via' = "none" /\ row' = "open" /\ route' = "none" /\ psMark' = fromPs
            /\ UNCHANGED <<wrote>>
       ELSE /\ wrote' = TRUE
            /\ UNCHANGED <<lane, via, row, route, psMark>>
  /\ UNCHANGED <<over, halves, preDeny, scriptDeny, risky, fromPs, shownTo, denied, decided, tries>>

Next == Ask \/ OwnerNext \/ RepeatBash \/ CoordRun \/ OwnerYes \/ OwnerNo \/ Write

Spec == Init /\ [][Next]_vars
\* la coordinadora pasa la lista y corre lo que se le da, la sesion repite por Bash lo que se le pide y escribe; el dueno
\* puede no contestar nunca
FairSpec == Spec /\ WF_vars(Ask) /\ WF_vars(OwnerNext) /\ WF_vars(RepeatBash) /\ WF_vars(CoordRun) /\ WF_vars(Write)

-----------------------------------------------------------------------------
\* Ningun renglon desaparece sin decision: si se fue, se declaro el carril, se escribio o el dueno dijo que no
NoRowVanishes == row = "gone" => (lane = "open" \/ decided \/ wrote)

\* Pasar el tope por delegacion, solo con las dos mitades; sin ellas, por el click del dueno
OverCapNeedsHalves == (lane = "open" /\ over /\ via = "delegacion") => halves

\* Lo que owner-next da como delegable, el guion lo acepta en pasar el tope
OwnerNextAgrees == (route = "delegable" /\ over) => halves

\* Liveness (con FairSpec): toda firma que se pide termina escrita, contestada por el dueno, o en su cuadro. Cubre la
\* pedida desde una consola que no firma: repetida por Bash como pide owner-next, tiene que llegar al cuadro
RowReachesOwner == (row = "open") ~> (shownTo \/ wrote \/ decided)
=============================================================================
