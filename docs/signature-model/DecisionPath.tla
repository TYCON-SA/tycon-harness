----------------------------- MODULE DecisionPath -----------------------------
(***************************************************************************)
(* El camino nuevo (owner-decisions.js): la sesion pide la decision, el    *)
(* cuadro lleva su codigo, el gancho del click la toma y corre el guion.   *)
(* Nadie repite el comando. El click en la pestana de la coordinadora vale *)
(* igual para una sesion de fondo (el sello nombra la que la pidio).       *)
(*                                                                         *)
(* Una decision por huella (code = ver). Los estados son las marcas wx de *)
(* la carpeta: pendiente, tomada, aplicada, fallida, negada.               *)
(*                                                                         *)
(* El guion corre como hijo del gancho. Pasa el pase (deja su marca), hace *)
(* su efecto, y al salir con 0 marca "aplicada" el mismo (T-1346,          *)
(* `aplicadaAlSalir`), aunque el gancho haya muerto. Si sale con error y   *)
(* el gancho vive, el gancho la marca fallida y avisa. La toma sin gancho  *)
(* ni guion vivos vence cuando alguien la mira (`vencerToma`).             *)
(***************************************************************************)
EXTENDS Naturals, FiniteSets

CONSTANTS MaxVer, MaxDeaths, CanClose   \* CanClose: la sesion que pidio se puede cerrar

Codes == 1..MaxVer
States == {"none", "pendiente", "tomada", "aplicada", "fallida", "negada"}

VARIABLES ver,       \* la huella vigente de lo pedido (cambia el comando: otro codigo)
          dec,       \* el estado de cada decision
          yes,       \* los codigos con un "Si, aprobar" de la persona que todavia no termino en nada
          shown,     \* el codigo del cuadro a la vista (0: ninguno)
          running,   \* el codigo cuyo guion vive (0: ninguno)
          hook,      \* el gancho que lo lanzo sigue vivo
          blocked,   \* el mundo cambio sin cambiar el comando: el guion va a fallar (otro carril, la lista)
          applied,   \* cuantas veces se aplico cada codigo
          told,      \* los codigos sobre los que la sesion que pidio recibio un aviso de que no se aplico
          lies,      \* avisos falsos: "no se aplico nada" sobre una decision aplicada
          alive,     \* la sesion que pidio vive
          deaths,    \* cuantas veces murio el gancho o el guion (acotado: uno que muere siempre no es un caso)
          started,   \* los codigos cuyo guion paso el pase (dejo su marca de guion)
          done,      \* los codigos cuyo guion ya hizo su efecto, sin salir todavia
          takes      \* cuantas veces un "Si" tomo cada codigo

vars == <<ver, dec, yes, shown, running, hook, blocked, applied, told, lies, alive, deaths, started, done, takes>>

TypeOK ==
  /\ ver \in Codes /\ dec \in [Codes -> States] /\ yes \subseteq Codes
  /\ shown \in 0..MaxVer /\ running \in 0..MaxVer /\ hook \in BOOLEAN
  /\ blocked \in BOOLEAN /\ applied \in [Codes -> 0..3] /\ told \subseteq Codes
  /\ lies \in BOOLEAN /\ alive \in BOOLEAN /\ deaths \in 0..MaxDeaths
  /\ started \subseteq Codes /\ done \subseteq Codes /\ takes \in [Codes -> 0..3]

Init ==
  /\ ver = 1 /\ dec = [c \in Codes |-> "none"] /\ yes = {} /\ shown = 0
  /\ running = 0 /\ hook = FALSE /\ blocked = FALSE /\ applied = [c \in Codes |-> 0] /\ told = {} /\ lies = FALSE
  /\ alive = TRUE /\ deaths = 0
  /\ started = {} /\ done = {} /\ takes = [c \in Codes |-> 0]

\* pedir: con el chequeo previo en si, guarda la decision (wx) y muestra el cuadro. La misma decision ya
\* usada no se vuelve a preguntar, salvo la fallida (D4)
Ask ==
  /\ alive /\ ~blocked
  /\ dec[ver] \in {"none", "pendiente", "fallida"}
  /\ dec' = [dec EXCEPT ![ver] = "pendiente"]
  /\ shown' = ver
  /\ told' = told \ {ver}
  \* D4 (reabrir): aparta la toma, sus guiones y la marca de fallida
  /\ started' = started \ {ver} /\ done' = done \ {ver}
  /\ UNCHANGED <<ver, yes, running, hook, blocked, applied, lies, alive, deaths, takes>>

\* alClick con "Si, aprobar" sobre el cuadro a la vista
ClickYes ==
  /\ shown > 0 /\ running = 0
  /\ takes[shown] < 3   \* acotado: a lo sumo tres "Si" por codigo
  /\ LET c == shown IN
     IF dec[c] # "pendiente"
       THEN /\ yes' = yes \ {c} /\ told' = told \cup {c}   \* "ya estaba ...": se avisa
            /\ UNCHANGED <<dec, running, hook, takes>>
       ELSE /\ dec' = [dec EXCEPT ![c] = "tomada"]
            /\ running' = c /\ hook' = TRUE
            /\ yes' = yes \cup {c}
            /\ takes' = [takes EXCEPT ![c] = @ + 1]
            /\ UNCHANGED told
  /\ UNCHANGED <<ver, shown, blocked, applied, lies, alive, deaths, started, done>>

\* alClick con "No": marca negada solo desde pendiente (D3)
ClickNo ==
  /\ shown > 0
  /\ LET c == shown IN
     /\ dec[c] = "pendiente"
     /\ dec' = [dec EXCEPT ![c] = "negada"]
     /\ lies' = (lies \/ running = c)
     /\ yes' = yes \ {c}
  /\ UNCHANGED <<ver, shown, running, hook, blocked, applied, told, alive, deaths, started, done, takes>>

\* el guion pasa el pase (exige "tomada"). Si falla: con el gancho vivo, fallida y aviso; sin el, sale sin marcar nada
Fails(c) ==
  /\ running' = 0 /\ hook' = FALSE
  /\ IF hook
       THEN /\ dec' = [dec EXCEPT ![c] = IF dec[c] = "negada" THEN "negada" ELSE "fallida"]
            /\ yes' = yes \ {c} /\ told' = told \cup {c}
       ELSE UNCHANGED <<dec, yes, told>>

Start ==
  /\ running > 0 /\ running \notin started
  /\ LET c == running IN
     IF dec[c] = "tomada" /\ ~blocked
       THEN /\ started' = started \cup {c}
            /\ UNCHANGED <<dec, yes, told, running, hook>>
       ELSE /\ Fails(c)
            /\ UNCHANGED started
  /\ UNCHANGED <<ver, shown, blocked, applied, lies, alive, deaths, done, takes>>

Effect ==
  /\ running > 0 /\ running \in started /\ running \notin done
  /\ LET c == running IN
     IF ~blocked
       THEN /\ applied' = [applied EXCEPT ![c] = @ + 1] /\ done' = done \cup {c}
            /\ UNCHANGED <<dec, yes, told, running, hook>>
       ELSE /\ Fails(c)
            /\ UNCHANGED <<applied, done>>
  /\ UNCHANGED <<ver, shown, blocked, lies, alive, deaths, started, takes>>

\* el guion sale con 0: marca "aplicada" el mismo (aplicada pesa sobre fallida)
Exit ==
  /\ running > 0 /\ running \in done
  /\ LET c == running IN
     /\ dec' = [dec EXCEPT ![c] = "aplicada"] /\ yes' = yes \ {c}
  /\ running' = 0 /\ hook' = FALSE
  /\ UNCHANGED <<ver, shown, blocked, applied, told, lies, alive, deaths, started, done, takes>>

Run == Start \/ Effect \/ Exit

\* el gancho muere (su tope de 60 s, se cierra la herramienta): el guion sigue
HookDies ==
  /\ hook /\ hook' = FALSE
  /\ deaths < MaxDeaths /\ deaths' = deaths + 1
  /\ UNCHANGED <<ver, dec, yes, shown, running, blocked, applied, told, lies, alive, started, done, takes>>

\* el guion muere sin salir (lo corta el plazo del gancho, la maquina se duerme): no marca nada
ScriptDies ==
  /\ running > 0 /\ running' = 0 /\ hook' = FALSE
  /\ deaths < MaxDeaths /\ deaths' = deaths + 1
  /\ UNCHANGED <<ver, dec, yes, shown, blocked, applied, told, lies, alive, started, done, takes>>

\* D1 (vencerToma): la toma sin gancho ni guion vivos vence cuando alguien la mira: el pedido o `status` de la sesion
\* que la pidio (viva). El click siguiente tambien la mira, pero pide otro click al cuadro ya contestado: el modelo no
\* lo cuenta. Sin guion arrancado vuelve a pendiente; con guion arrancado queda fallida ("no se si se aplico"). Las dos
\* con aviso.
Reap ==
  /\ \E c \in Codes :
       /\ dec[c] = "tomada" /\ running # c
       /\ alive
       /\ dec' = [dec EXCEPT ![c] = IF c \in started THEN "fallida" ELSE "pendiente"]
       /\ told' = told \cup {c}
       /\ yes' = yes \ {c}
  /\ UNCHANGED <<ver, shown, running, hook, blocked, applied, lies, alive, deaths, started, done, takes>>

ChangeCommand ==
  /\ ver < MaxVer /\ ver' = ver + 1
  /\ UNCHANGED <<dec, yes, shown, running, hook, blocked, applied, told, lies, alive, deaths, started, done, takes>>

ToggleBlocked ==
  /\ blocked' = ~blocked
  /\ UNCHANGED <<ver, dec, yes, shown, running, hook, applied, told, lies, alive, deaths, started, done, takes>>

Close ==
  /\ CanClose /\ alive /\ alive' = FALSE
  /\ UNCHANGED <<ver, dec, yes, shown, running, hook, blocked, applied, told, lies, deaths, started, done, takes>>

Next == Ask \/ ClickYes \/ ClickNo \/ Run \/ HookDies \/ ScriptDies \/ Reap \/ ChangeCommand \/ ToggleBlocked \/ Close

Spec == Init /\ [][Next]_vars
FairSpec == Spec /\ WF_vars(Start) /\ WF_vars(Effect) /\ WF_vars(Exit) /\ WF_vars(Reap)

-----------------------------------------------------------------------------
\* Nada entra sin click: cada efecto tiene su toma, y la toma solo la pone un "Si"
NoApplyWithoutClick == \A c \in Codes : applied[c] <= takes[c]

\* Una decision no se aplica dos veces
NoDoubleApply == \A c \in Codes : applied[c] <= 1

\* Un "Si" nunca queda colgado en silencio: o corre, o se aplico, o la sesion que pidio tiene el aviso, o la toma
\* espera a que alguien la mire
NoSilentLostClick ==
  \A c \in yes : running = c \/ dec[c] = "aplicada" \/ c \in told \/ dec[c] = "tomada"

\* Ningun aviso dice "no se aplico nada" sobre algo aplicado o que se esta aplicando
NoFalseNotice == ~lies

\* Liveness (con FairSpec): un "Si" termina aplicado o avisado
ClickEndsResolved == \A c \in Codes : (c \in yes) ~> (dec[c] = "aplicada" \/ c \in told \/ c \notin yes)
=============================================================================
