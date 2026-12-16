----------------------------- MODULE DecisionPath -----------------------------
(***************************************************************************)
(* El camino nuevo de la parte A (owner-decisions.js): la sesion pide la   *)
(* decision, el cuadro lleva su codigo, el gancho del click la toma y      *)
(* corre el guion. Nadie repite el comando.                                *)
(*                                                                         *)
(* Una decision por huella (code = ver). Los estados son las marcas wx de *)
(* la carpeta: pendiente, tomada, aplicada, fallida, negada.               *)
(*                                                                         *)
(* PartD = TRUE agrega lo que este modelo le pide a la parte D:            *)
(*   D1  una decision tomada cuyo gancho murio vuelve a pendiente con      *)
(*       aviso a la sesion (se vence la toma, no el click);                *)
(*   D2  el click en la pestana de la coordinadora confirmada vale para    *)
(*       una sesion de fondo (el sello nombra la sesion que la pidio);    *)
(*   D3  "No" no pisa una decision ya tomada (marcar negada solo desde     *)
(*       pendiente);                                                       *)
(*   D4  una decision fallida se puede volver a preguntar (vuelve a        *)
(*       pendiente con un click nuevo), sin cambiar el comando.            *)
(***************************************************************************)
EXTENDS Naturals, FiniteSets

CONSTANTS MaxVer, PartD, MaxDeaths, BgInit, CanClose   \* CanClose: la sesion que pidio se puede cerrar   \* BgInit: los valores posibles de "corre de fondo" al empezar

Codes == 1..MaxVer
States == {"none", "pendiente", "tomada", "aplicada", "fallida", "negada"}

VARIABLES ver,       \* la huella vigente de lo pedido (cambia el comando: otro codigo)
          dec,       \* el estado de cada decision
          yes,       \* los codigos con un "Si, aprobar" de la persona que todavia no termino en nada
          shown,     \* el codigo del cuadro a la vista (0: ninguno)
          where,     \* donde se mostro: la pestana de la sesion o la de la coordinadora
          running,   \* el codigo cuyo guion corre el gancho (0: ninguno)
          blocked,   \* el mundo cambio sin cambiar el comando: el guion va a fallar (otro carril, la lista)
          applied,   \* cuantas veces se aplico cada codigo
          told,      \* los codigos sobre los que la sesion que pidio recibio un aviso de que no se aplico
          lies,      \* avisos falsos: "no se aplico nada" sobre una decision aplicada
          alive, bg, \* la sesion vive; corre de fondo (su cuadro va a la coordinadora)
          deaths,    \* cuantas veces murio el gancho (acotado: un gancho que muere siempre no es un caso)
          started,   \* los codigos cuyo guion paso el pase (dejo su marca de guion)
          done,      \* los codigos cuyo guion ya hizo su efecto, sin que el gancho marque "aplicada" todavia
          takes      \* cuantas veces un "Si" tomo cada codigo

vars == <<ver, dec, yes, shown, where, running, blocked, applied, told, lies, alive, bg, deaths, started, done, takes>>

TypeOK ==
  /\ ver \in Codes /\ dec \in [Codes -> States] /\ yes \subseteq Codes
  /\ shown \in 0..MaxVer /\ where \in {"propia", "coord"} /\ running \in 0..MaxVer
  /\ blocked \in BOOLEAN /\ applied \in [Codes -> 0..3] /\ told \subseteq Codes
  /\ lies \in BOOLEAN /\ alive \in BOOLEAN /\ bg \in BOOLEAN /\ deaths \in 0..MaxDeaths
  /\ started \subseteq Codes /\ done \subseteq Codes /\ takes \in [Codes -> 0..3]

Init ==
  /\ ver = 1 /\ dec = [c \in Codes |-> "none"] /\ yes = {} /\ shown = 0 /\ where = "propia"
  /\ running = 0 /\ blocked = FALSE /\ applied = [c \in Codes |-> 0] /\ told = {} /\ lies = FALSE
  /\ alive = TRUE /\ bg \in BgInit /\ deaths = 0
  /\ started = {} /\ done = {} /\ takes = [c \in Codes |-> 0]

\* pedir: con el chequeo previo en si, guarda la decision (wx) y muestra el cuadro. La misma decision ya
\* usada no se vuelve a preguntar (salvo D4 para la fallida)
Ask ==
  /\ alive /\ ~blocked
  /\ \/ dec[ver] \in {"none", "pendiente"}
     \/ PartD /\ dec[ver] = "fallida"
  /\ dec' = [dec EXCEPT ![ver] = "pendiente"]
  /\ shown' = ver
  /\ where' = IF bg THEN "coord" ELSE "propia"
  /\ told' = told \ {ver}
  \* D4 (reabrir): aparta la toma, sus guiones y la marca de fallida
  /\ started' = started \ {ver} /\ done' = done \ {ver}
  /\ UNCHANGED <<ver, yes, running, blocked, applied, lies, alive, bg, deaths, takes>>

\* alClick con "Si, aprobar" sobre el cuadro a la vista
ClickYes ==
  /\ shown > 0 /\ running = 0
  /\ takes[shown] < 3   \* acotado: a lo sumo tres "Si" por codigo
  /\ LET c == shown IN
     IF where = "coord" /\ ~PartD
       THEN \* el cuadro lo mostro otra sesion: el aviso le llega a la coordinadora, no a la que pidio
            /\ yes' = yes \cup {c}
            /\ UNCHANGED <<dec, running, told, deaths>>
     ELSE IF dec[c] # "pendiente"
       THEN /\ yes' = yes \ {c} /\ told' = told \cup {c}   \* "ya estaba ...": se avisa
            /\ UNCHANGED <<dec, running, deaths>>
       ELSE /\ dec' = [dec EXCEPT ![c] = "tomada"]
            /\ running' = c
            /\ yes' = yes \cup {c}
            /\ UNCHANGED told
  /\ takes' = IF where = "coord" /\ ~PartD THEN takes ELSE IF dec[shown] = "pendiente" THEN [takes EXCEPT ![shown] = @ + 1] ELSE takes
  /\ UNCHANGED <<ver, shown, where, blocked, applied, lies, alive, bg, deaths, started, done>>

\* alClick con "No"
ClickNo ==
  /\ shown > 0
  /\ LET c == shown IN
     /\ IF PartD THEN dec[c] = "pendiente" ELSE dec[c] # "none"
     \* el codigo de hoy crea la marca .negada aunque ya este tomada o aplicada, y avisa "no se aplico nada"
     /\ dec' = [dec EXCEPT ![c] = IF dec[c] \in {"aplicada", "fallida"} THEN dec[c] ELSE "negada"]
     /\ lies' = (lies \/ dec[c] = "aplicada" \/ running = c)
     /\ yes' = yes \ {c}
  /\ UNCHANGED <<ver, shown, where, running, blocked, applied, told, alive, bg, deaths, started, done, takes>>

\* el guion de la decision, en tres pasos como en main: pasa el pase (deja su marca), hace su efecto, y el gancho marca
\* "aplicada". El pase exige "tomada": una marca .negada lo rechaza.
Start ==
  /\ running > 0 /\ running \notin started
  /\ LET c == running IN
     IF dec[c] = "tomada" /\ ~blocked
       THEN /\ started' = started \cup {c}
            /\ UNCHANGED <<dec, yes, told, running>>
       ELSE /\ dec' = [dec EXCEPT ![c] = IF dec[c] = "negada" THEN "negada" ELSE "fallida"]
            /\ yes' = yes \ {c} /\ told' = told \cup {c} /\ running' = 0
            /\ UNCHANGED started
  /\ UNCHANGED <<ver, shown, where, blocked, applied, lies, alive, bg, deaths, done, takes>>

Effect ==
  /\ running > 0 /\ running \in started /\ running \notin done
  /\ LET c == running IN
     IF ~blocked
       THEN /\ applied' = [applied EXCEPT ![c] = @ + 1] /\ done' = done \cup {c}
            /\ UNCHANGED <<dec, yes, told, running>>
       ELSE /\ dec' = [dec EXCEPT ![c] = "fallida"] /\ yes' = yes \ {c} /\ told' = told \cup {c} /\ running' = 0
            /\ UNCHANGED <<applied, done>>
  /\ UNCHANGED <<ver, shown, where, blocked, lies, alive, bg, deaths, started, takes>>

Mark ==
  /\ running > 0 /\ running \in done
  /\ LET c == running IN
     /\ dec' = [dec EXCEPT ![c] = "aplicada"] /\ yes' = yes \ {c}
  /\ running' = 0
  /\ UNCHANGED <<ver, shown, where, blocked, applied, told, lies, alive, bg, deaths, started, done, takes>>

Run == Start \/ Effect \/ Mark

\* el gancho muere entre "tomada" y el final (su tope de 60 s, la maquina se duerme, se cierra la herramienta)
HookDies ==
  /\ running > 0 /\ running' = 0
  /\ deaths < MaxDeaths /\ deaths' = deaths + 1
  /\ UNCHANGED <<ver, dec, yes, shown, where, blocked, applied, told, lies, alive, bg, started, done, takes>>

\* D1 como quedo en main (vencerToma): la toma sin gancho vivo vence cuando alguien la mira: el pedido o `status` de
\* la sesion que la pidio (viva). El click siguiente tambien la mira, pero pide otro click al cuadro ya contestado: el
\* modelo no lo cuenta (con WF supondria que siempre llega). Sin guion arrancado vuelve a pendiente
\* ("el click no aprobo nada"); con guion arrancado queda fallida ("no se si se aplico"). Las dos con aviso.
Reap ==
  /\ PartD
  /\ \E c \in Codes :
       /\ dec[c] = "tomada" /\ running # c
       /\ alive
       /\ dec' = [dec EXCEPT ![c] = IF c \in started THEN "fallida" ELSE "pendiente"]
       /\ told' = told \cup {c}
       /\ yes' = yes \ {c}
  /\ UNCHANGED <<ver, shown, where, running, blocked, applied, lies, alive, bg, deaths, started, done, takes>>

ChangeCommand ==
  /\ ver < MaxVer /\ ver' = ver + 1
  /\ UNCHANGED <<dec, yes, shown, where, running, blocked, applied, told, lies, alive, bg, deaths, started, done, takes>>

ToggleBlocked ==
  /\ blocked' = ~blocked
  /\ UNCHANGED <<ver, dec, yes, shown, where, running, applied, told, lies, alive, bg, deaths, started, done, takes>>

Close ==
  /\ CanClose /\ alive /\ alive' = FALSE
  /\ UNCHANGED <<ver, dec, yes, shown, where, running, blocked, applied, told, lies, bg, deaths, started, done, takes>>

Next == Ask \/ ClickYes \/ ClickNo \/ Run \/ HookDies \/ Reap \/ ChangeCommand \/ ToggleBlocked \/ Close

Spec == Init /\ [][Next]_vars
FairSpec == Spec /\ WF_vars(Start) /\ WF_vars(Effect) /\ WF_vars(Mark) /\ WF_vars(Reap)

-----------------------------------------------------------------------------
\* Nada entra sin click: cada efecto tiene su toma, y la toma solo la pone un "Si"
NoApplyWithoutClick == \A c \in Codes : applied[c] <= takes[c]

\* Una decision no se aplica dos veces
NoDoubleApply == \A c \in Codes : applied[c] <= 1

\* Un "Si" nunca queda colgado en silencio: o corre, o se aplico, o la sesion que pidio tiene el aviso
NoSilentLostClick ==
  \A c \in yes : running = c \/ dec[c] = "aplicada" \/ c \in told \/ (dec[c] = "tomada" /\ PartD)

\* Ningun aviso dice "no se aplico nada" sobre algo aplicado o que se esta aplicando
NoFalseNotice == ~lies

\* Liveness (con FairSpec): un "Si" sobre la decision vigente termina aplicado o avisado
ClickEndsResolved == \A c \in Codes : (c \in yes) ~> (dec[c] = "aplicada" \/ c \in told \/ c \notin yes)
=============================================================================
