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

CONSTANTS MaxVer, PartD, MaxDeaths, BgInit   \* BgInit: los valores posibles de "corre de fondo" al empezar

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
          deaths     \* cuantas veces murio el gancho (acotado: un gancho que muere siempre no es un caso)

vars == <<ver, dec, yes, shown, where, running, blocked, applied, told, lies, alive, bg, deaths>>

TypeOK ==
  /\ ver \in Codes /\ dec \in [Codes -> States] /\ yes \subseteq Codes
  /\ shown \in 0..MaxVer /\ where \in {"propia", "coord"} /\ running \in 0..MaxVer
  /\ blocked \in BOOLEAN /\ applied \in [Codes -> 0..3] /\ told \subseteq Codes
  /\ lies \in BOOLEAN /\ alive \in BOOLEAN /\ bg \in BOOLEAN /\ deaths \in 0..MaxDeaths

Init ==
  /\ ver = 1 /\ dec = [c \in Codes |-> "none"] /\ yes = {} /\ shown = 0 /\ where = "propia"
  /\ running = 0 /\ blocked = FALSE /\ applied = [c \in Codes |-> 0] /\ told = {} /\ lies = FALSE
  /\ alive = TRUE /\ bg \in BgInit /\ deaths = 0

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
  /\ UNCHANGED <<ver, yes, running, blocked, applied, lies, alive, bg, deaths>>

\* alClick con "Si, aprobar" sobre el cuadro a la vista
ClickYes ==
  /\ shown > 0 /\ running = 0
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
  /\ UNCHANGED <<ver, shown, where, blocked, applied, lies, alive, bg, deaths>>

\* alClick con "No"
ClickNo ==
  /\ shown > 0
  /\ LET c == shown IN
     /\ IF PartD THEN dec[c] = "pendiente" ELSE dec[c] # "none"
     \* el codigo de hoy crea la marca .negada aunque ya este tomada o aplicada, y avisa "no se aplico nada"
     /\ dec' = [dec EXCEPT ![c] = IF dec[c] \in {"aplicada", "fallida"} THEN dec[c] ELSE "negada"]
     /\ lies' = (lies \/ dec[c] = "aplicada" \/ running = c)
     /\ yes' = yes \ {c}
  /\ UNCHANGED <<ver, shown, where, running, blocked, applied, told, alive, bg, deaths>>

\* el guion de la decision termina (el pase exige el estado "tomada": una marca .negada lo rechaza)
Run ==
  /\ running > 0
  /\ LET c == running IN
     IF dec[c] = "tomada" /\ ~blocked
       THEN /\ dec' = [dec EXCEPT ![c] = "aplicada"]
            /\ applied' = [applied EXCEPT ![c] = @ + 1]
            /\ yes' = yes \ {c}
            /\ UNCHANGED told
       ELSE /\ dec' = [dec EXCEPT ![c] = IF dec[c] = "negada" THEN "negada" ELSE "fallida"]
            /\ yes' = yes \ {c}
            /\ told' = told \cup {c}
            /\ UNCHANGED applied
  /\ running' = 0
  /\ UNCHANGED <<ver, shown, where, blocked, lies, alive, bg, deaths>>

\* el gancho muere entre "tomada" y el final (su tope de 60 s, la maquina se duerme, se cierra la herramienta)
HookDies ==
  /\ running > 0 /\ running' = 0
  /\ deaths < MaxDeaths /\ deaths' = deaths + 1
  /\ UNCHANGED <<ver, dec, yes, shown, where, blocked, applied, told, lies, alive, bg>>

\* D1: la toma sin gancho vivo vence y vuelve a pendiente, con aviso
Reap ==
  /\ PartD
  /\ \E c \in Codes :
       /\ dec[c] = "tomada" /\ running # c
       /\ dec' = [dec EXCEPT ![c] = "pendiente"]
       /\ told' = told \cup {c}
       /\ yes' = yes \ {c}
  /\ UNCHANGED <<ver, shown, where, running, blocked, applied, lies, alive, bg, deaths>>

ChangeCommand ==
  /\ ver < MaxVer /\ ver' = ver + 1
  /\ UNCHANGED <<dec, yes, shown, where, running, blocked, applied, told, lies, alive, bg, deaths>>

ToggleBlocked ==
  /\ blocked' = ~blocked
  /\ UNCHANGED <<ver, dec, yes, shown, where, running, applied, told, lies, alive, bg, deaths>>

Close ==
  /\ alive /\ alive' = FALSE
  /\ UNCHANGED <<ver, dec, yes, shown, where, running, blocked, applied, told, lies, bg, deaths>>

Next == Ask \/ ClickYes \/ ClickNo \/ Run \/ HookDies \/ Reap \/ ChangeCommand \/ ToggleBlocked \/ Close

Spec == Init /\ [][Next]_vars
FairSpec == Spec /\ WF_vars(Run) /\ WF_vars(Reap)

-----------------------------------------------------------------------------
\* Nada entra sin click: lo aplicado paso por "tomada", que solo pone el click
NoApplyWithoutClick == \A c \in Codes : applied[c] > 0 => dec[c] = "aplicada"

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
