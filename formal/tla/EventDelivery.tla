---------------------------- MODULE EventDelivery ----------------------------
(***************************************************************************)
(* TLA-2. How events reach a subscriber, and how wait_for_response learns  *)
(* of an answer.                                                           *)
(*                                                                         *)
(* Actors: the service appending events and trimming old ones (retention), *)
(* one subscriber that reads from a stream or by polling, saves its cursor *)
(* now and then, drops its connection or crashes, and comes back with the  *)
(* cursor it saved. One caller of wait_for_response, waiting on the ask    *)
(* that the first event resolves. A service restart, which closes every    *)
(* connection and forgets everything held in memory.                       *)
(*                                                                         *)
(* A poll is a connection that closes after a few events, so the model     *)
(* does not tell the two apart.                                            *)
(*                                                                         *)
(* Size checked: 3 events, 2 trims, 2 dropped connections, 1 restart,      *)
(* 2 wait calls.                                                           *)
(***************************************************************************)
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS
  MaxEvents,   \* events appended in all
  MaxTrims,    \* events removed by retention in all
  MaxDrops,    \* connections lost by the subscriber
  MaxRestarts, \* restarts of the service
  MaxWaits,    \* calls to wait_for_response
  Bug          \* "none", or the seeded mistake to model

\* The seeded mistakes. EventDelivery.bugs.json names the invariant each one must break.
ASSUME Bug \in {
  "none",
  "position-from-count", \* a new event's position is the number of stored events plus one
  "id-per-delivery",     \* an event is given a fresh ID each time it is sent
  "resume-from-head",    \* a returning subscriber is started at the newest event
  "inclusive-cursor",    \* a read starts at the cursor's own event, not after it
  "lost-wakeup",         \* the wait call looks, then registers, and a timeout does not look again
  "trim-without-notice", \* a reader behind the trim point is not told, and waits for nothing
  "wait-forever"         \* the wait call has no timeout
}

VARIABLES
  \* Stored by the service.
  log,       \* the events kept, oldest first, each [pos, id]
  lastPos,   \* the highest position given out
  trimmedTo, \* the highest position removed by retention, 0 when none was
  \* Held in the service's memory.
  open,      \* whether the subscriber's connection is up
  sentTo,    \* the position the connection has sent up to
  \* The subscriber.
  saved,     \* the cursor it has stored
  seen,      \* history: every event it was handed, in order, each [pos, id, epoch]
  told,      \* history: the positions it was told were trimmed
  epoch,     \* counts its connections
  \* The caller of wait_for_response.
  waitPc,     \* "idle", "looked", "parked", "returned" or "failed"
  waitResult, \* "none", "resolved" or "open"
  missed,     \* history: a call returned "open" although the ask was resolved
  \* History and bounds.
  made, \* every event ever appended, in order
  trims,
  drops,
  restarts,
  waits

service == <<log, lastPos, trimmedTo, made>>
subscriber == <<open, sentTo, saved, seen, told, epoch>>
waiter == <<waitPc, waitResult, missed, waits>>
vars == <<service, subscriber, waiter, trims, drops, restarts>>

\* The ask the caller waits on is resolved by the first event.
Resolved == Len(made) > 0

Event == [pos : 1..(MaxEvents + 1), id : 1..(2 * MaxEvents + 20)]

TypeOK ==
  /\ log \in Seq(Event)
  /\ lastPos \in 0..MaxEvents
  /\ trimmedTo \in 0..MaxEvents
  /\ open \in BOOLEAN
  /\ sentTo \in 0..MaxEvents
  /\ saved \in 0..MaxEvents
  /\ told \subseteq 1..MaxEvents
  /\ epoch \in 0..(MaxDrops + MaxRestarts + 1)
  /\ waitPc \in {"idle", "looked", "parked", "returned", "failed"}
  /\ waitResult \in {"none", "resolved", "open"}
  /\ missed \in BOOLEAN
  /\ made \in Seq(Event)
  /\ trims \in 0..MaxTrims
  /\ drops \in 0..MaxDrops
  /\ restarts \in 0..MaxRestarts
  /\ waits \in 0..MaxWaits

Init ==
  /\ log = <<>>
  /\ lastPos = 0
  /\ trimmedTo = 0
  /\ open = FALSE
  /\ sentTo = 0
  /\ saved = 0
  /\ seen = <<>>
  /\ told = {}
  /\ epoch = 0
  /\ waitPc = "idle"
  /\ waitResult = "none"
  /\ missed = FALSE
  /\ made = <<>>
  /\ trims = 0
  /\ drops = 0
  /\ restarts = 0
  /\ waits = 0

-----------------------------------------------------------------------------
\* The service appends an event. The same step wakes a caller parked on it.
AppendEvent ==
  /\ Len(made) < MaxEvents
  /\ LET pos == IF Bug = "position-from-count" THEN Len(log) + 1 ELSE lastPos + 1
         event == [pos |-> pos, id |-> Len(made) + 1]
     IN /\ log' = Append(log, event)
        /\ made' = Append(made, event)
        /\ lastPos' = pos
  /\ IF waitPc = "parked" /\ ~Resolved
       THEN waitPc' = "returned" /\ waitResult' = "resolved"
       ELSE UNCHANGED <<waitPc, waitResult>>
  /\ UNCHANGED <<trimmedTo, subscriber, missed, waits, trims, drops, restarts>>

\* Retention removes the oldest event.
Trim ==
  /\ trims < MaxTrims
  /\ log # <<>>
  /\ trimmedTo' = Head(log).pos
  /\ log' = Tail(log)
  /\ trims' = trims + 1
  /\ UNCHANGED <<lastPos, made, subscriber, waiter, drops, restarts>>

\* The subscriber connects and presents the cursor it saved.
Connect ==
  /\ ~open
  /\ open' = TRUE
  /\ epoch' = epoch + 1
  /\ sentTo' = IF Bug = "resume-from-head" THEN lastPos ELSE saved
  /\ UNCHANGED <<service, saved, seen, told, waiter, trims, drops, restarts>>

Later ==
  {i \in 1..Len(log) :
    IF Bug = "inclusive-cursor" THEN log[i].pos >= sentTo ELSE log[i].pos > sentTo}

\* One read. A reader behind the trim point is told so first, then carries on
\* from what is left. Otherwise it is handed the next event after its position.
Deliver ==
  /\ open
  /\ IF sentTo < trimmedTo
       THEN /\ Bug # "trim-without-notice"
            /\ told' = told \cup ((sentTo + 1)..trimmedTo)
            /\ sentTo' = trimmedTo
            /\ UNCHANGED seen
       ELSE /\ \E i \in Later :
                 /\ \A j \in Later : i <= j
                 /\ seen' = Append(seen, [
                      pos |-> log[i].pos,
                      id |-> IF Bug = "id-per-delivery" THEN MaxEvents + Len(seen) + 1 ELSE log[i].id,
                      epoch |-> epoch
                    ])
                 /\ sentTo' = log[i].pos
            /\ UNCHANGED told
  /\ UNCHANGED <<service, open, saved, epoch, waiter, trims, drops, restarts>>

\* The subscriber stores the cursor of what it has handled so far.
Save ==
  /\ open
  /\ saved # sentTo
  /\ saved' = sentTo
  /\ UNCHANGED <<service, open, sentTo, seen, told, epoch, waiter, trims, drops, restarts>>

\* The connection drops, or the subscriber crashes. Whatever it had not saved is forgotten.
Drop ==
  /\ open
  /\ drops < MaxDrops
  /\ open' = FALSE
  /\ drops' = drops + 1
  /\ UNCHANGED <<service, sentTo, saved, seen, told, epoch, waiter, trims, restarts>>

\* The service restarts. Connections close and a parked call fails with an error.
Restart ==
  /\ restarts < MaxRestarts
  /\ restarts' = restarts + 1
  /\ open' = FALSE
  /\ IF waitPc \in {"looked", "parked"}
       THEN waitPc' = "failed"
       ELSE UNCHANGED waitPc
  /\ UNCHANGED <<service, sentTo, saved, seen, told, epoch, waitResult, missed, waits, trims, drops>>

\* wait_for_response begins. Done right, looking and parking are one step.
WaitCall ==
  /\ waitPc \in {"idle", "returned", "failed"}
  /\ waits < MaxWaits
  /\ waits' = waits + 1
  /\ IF Resolved
       THEN waitPc' = "returned" /\ waitResult' = "resolved"
       ELSE /\ waitPc' = IF Bug = "lost-wakeup" THEN "looked" ELSE "parked"
            /\ waitResult' = "none"
  /\ UNCHANGED <<service, subscriber, missed, trims, drops, restarts>>

\* Only a broken service has this step: parking happens after the look.
WaitPark ==
  /\ waitPc = "looked"
  /\ waitPc' = "parked"
  /\ UNCHANGED <<service, subscriber, waitResult, missed, waits, trims, drops, restarts>>

\* The call's timeout passes. It looks once more before saying "open".
WaitTimeout ==
  /\ waitPc = "parked"
  /\ Bug # "wait-forever"
  /\ waitPc' = "returned"
  /\ waitResult' = IF Resolved /\ Bug # "lost-wakeup" THEN "resolved" ELSE "open"
  /\ missed' = (missed \/ (waitResult' = "open" /\ Resolved))
  /\ UNCHANGED <<service, subscriber, waits, trims, drops, restarts>>

Next ==
  \/ AppendEvent \/ Trim
  \/ Connect \/ Deliver \/ Save \/ Drop
  \/ Restart
  \/ WaitCall \/ WaitPark \/ WaitTimeout

Spec ==
  /\ Init
  /\ [][Next]_vars
  /\ WF_vars(Connect) /\ WF_vars(Deliver) /\ WF_vars(Save)
  /\ WF_vars(WaitPark) /\ WF_vars(WaitTimeout)

-----------------------------------------------------------------------------
MadePositions == {made[i].pos : i \in 1..Len(made)}
SeenPositions == {seen[i].pos : i \in 1..Len(seen)}

\* I5. Positions strictly increase within the log.
I5_PositionsIncrease == \A i, j \in 1..Len(made) : i < j => made[i].pos < made[j].pos

\* I5. An event's ID never changes, however often it is delivered.
I5_IdNeverChanges ==
  \A i \in 1..Len(seen) : \E j \in 1..Len(made) :
    made[j].pos = seen[i].pos /\ made[j].id = seen[i].id

\* I6. A subscriber that resumes from its cursor receives every later event,
\* unless it is told history was trimmed: nothing below what it has been
\* handed, or below its saved cursor, went missing without notice.
I6_NoSilentGap ==
  \A p \in MadePositions :
    ((\E q \in SeenPositions : p < q) \/ p <= saved) => p \in SeenPositions \cup told

\* I6. Within one connection, events arrive in order and once.
I6_InOrder ==
  \A i, j \in 1..Len(seen) :
    (i < j /\ seen[i].epoch = seen[j].epoch) => seen[i].pos < seen[j].pos

\* I9. wait_for_response never returns "open" for an ask that is already resolved.
I9_WaitNeverMissesAnAnswer == ~missed

\* Liveness. A subscriber that keeps reconnecting ends up with everything.
SubscriberCatchesUp == <>[](saved = lastPos)

\* Liveness. Every wait call returns.
EveryWaitReturns == (waitPc \in {"looked", "parked"}) ~> (waitPc \in {"returned", "failed"})
=============================================================================
