---------------------------- MODULE AskLifecycle ----------------------------
(***************************************************************************)
(* TLA-1. The life of one ask while several parties act on it at once.     *)
(*                                                                         *)
(* Actors: one answer submission per key in Keys (two devices, or one      *)
(* device retrying under a new key), the agent cancelling, and the expiry  *)
(* alarm. Each may repeat its request. The service handles a request in    *)
(* one transaction, and may crash after the commit and before the reply,   *)
(* in which case the caller never hears and sends again.                   *)
(*                                                                         *)
(* The transitions come from AskTable, which is generated from the table   *)
(* the code executes (packages/protocol/src/ask-machine.ts).               *)
(*                                                                         *)
(* Size checked: 2 keys, 2 sends per caller, 2 lost replies.               *)
(***************************************************************************)
EXTENDS AskTable, Naturals, Sequences, FiniteSets

CONSTANTS
  Keys,     \* idempotency keys, one per answer submission
  MaxSends, \* how often one caller may send its request
  MaxLost,  \* how many replies may be lost in total
  Bug       \* "none", or the seeded mistake to model

\* The seeded mistakes. AskLifecycle.bugs.json names the invariant each one must break.
ASSUME Bug \in {
  "none",
  "reopen",              \* the table lets an answer leave a final state
  "store-before-check",  \* the response is written before the state is looked at
  "event-after-commit",  \* the event is appended in a second step
  "refuse-replay",       \* a repeated answer is refused instead of replayed
  "ignore-key",          \* any answer to an answered ask is reported as accepted
  "silent-on-repeat"     \* a request that changes nothing gets no reply
}

NoKey == "no key"
Callers == Keys \cup {"agent", "alarm"}
ASSUME NoKey \notin Keys /\ Keys \cap {"agent", "alarm"} = {}

OpOf(c) == IF c \in Keys THEN "answer" ELSE IF c = "agent" THEN "cancel" ELSE "expire"
ASSUME \A c \in Callers : OpOf(c) \in Operations

\* The table the service runs. The seeded mistake lets an answer leave a final state.
Table ==
  IF Bug = "reopen"
    THEN Transitions \cup {[from |-> "cancelled", operation |-> "answer", to |-> "answered"]}
    ELSE Transitions

VARIABLES
  state,       \* the stored state of the ask
  responseKey, \* the key of the stored response, or NoKey
  responses,   \* every response ever written to the store, in order
  events,      \* every ask.resolved event appended to the log, in order
  owed,        \* events a broken service has still to append (always empty when Bug = "none")
  status,      \* per caller: "idle", "waiting" for a reply, or "done"
  sends,       \* per caller: requests sent so far
  replies,     \* per caller: every distinct reply it has received
  lost         \* replies lost so far

vars == <<state, responseKey, responses, events, owed, status, sends, replies, lost>>

Reply == [ok : BOOLEAN, state : States]

TypeOK ==
  /\ state \in States
  /\ responseKey \in Keys \cup {NoKey}
  /\ responses \in Seq(Keys)
  /\ events \in Seq(States)
  /\ owed \in Seq(States)
  /\ status \in [Callers -> {"idle", "waiting", "done"}]
  /\ sends \in [Callers -> 0..MaxSends]
  /\ replies \in [Callers -> SUBSET Reply]
  /\ lost \in 0..MaxLost

Init ==
  /\ state = InitialState
  /\ responseKey = NoKey
  /\ responses = <<>>
  /\ events = <<>>
  /\ owed = <<>>
  /\ status = [c \in Callers |-> "idle"]
  /\ sends = [c \in Callers |-> 0]
  /\ replies = [c \in Callers |-> {}]
  /\ lost = 0

\* A caller sends its request, for the first time or again.
Send(c) ==
  /\ status[c] \in {"idle", "done"}
  /\ sends[c] < MaxSends
  /\ status' = [status EXCEPT ![c] = "waiting"]
  /\ sends' = [sends EXCEPT ![c] = @ + 1]
  /\ UNCHANGED <<state, responseKey, responses, events, owed, replies, lost>>

Rows(op) == {t \in Table : t.from = state /\ t.operation = op}

\* The service handles one request in one transaction. The reply then either
\* reaches the caller, or is lost and the caller is left waiting to retry.
Handle(c, delivered) ==
  /\ status[c] = "waiting"
  /\ LET op == OpOf(c)
         applies == Rows(op) # {}
         to == (CHOOSE t \in Rows(op) : TRUE).to
         sameResult == \E t \in Table : t.operation = op /\ t.to = state
         sameKey == op # "answer" \/ responseKey = c \/ Bug = "ignore-key"
         replay == sameResult /\ sameKey /\ Bug # "refuse-replay"
         ok == applies \/ replay
     IN
       /\ Bug = "silent-on-repeat" => applies
       /\ IF applies
            THEN /\ state' = to
                 /\ responseKey' = IF op = "answer" THEN c ELSE NoKey
                 /\ responses' = IF op = "answer" THEN Append(responses, c) ELSE responses
                 /\ IF Bug = "event-after-commit"
                      THEN owed' = Append(owed, to) /\ events' = events
                      ELSE events' = Append(events, to) /\ owed' = owed
            ELSE /\ responses' = IF Bug = "store-before-check" /\ op = "answer"
                                   THEN Append(responses, c)
                                   ELSE responses
                 /\ UNCHANGED <<state, responseKey, events, owed>>
       /\ IF delivered
            THEN /\ replies' = [replies EXCEPT ![c] = @ \cup {[ok |-> ok, state |-> state']}]
                 /\ status' = [status EXCEPT ![c] = "done"]
                 /\ lost' = lost
            ELSE /\ lost < MaxLost
                 /\ lost' = lost + 1
                 /\ UNCHANGED <<replies, status>>
  /\ UNCHANGED sends

\* Only a broken service has this step: the event is appended after the commit.
AppendOwed ==
  /\ owed # <<>>
  /\ events' = Append(events, Head(owed))
  /\ owed' = Tail(owed)
  /\ UNCHANGED <<state, responseKey, responses, status, sends, replies, lost>>

Next ==
  \/ \E c \in Callers : Send(c) \/ Handle(c, TRUE) \/ Handle(c, FALSE)
  \/ AppendOwed

Spec ==
  /\ Init
  /\ [][Next]_vars
  /\ \A c \in Callers : WF_vars(Handle(c, TRUE))
  /\ WF_vars(AppendOwed)

-----------------------------------------------------------------------------
\* I2. The last three states are final and never change.
I2_FinalStatesNeverChange == [][(state \in FinalStates) => (state' = state)]_vars

\* I3. A response exists exactly when the ask is answered, and there is one at most.
I3_ResponseExactlyWhenAnswered ==
  /\ (responseKey # NoKey) <=> (state = "answered")
  /\ Len(responses) = IF state = "answered" THEN 1 ELSE 0
  /\ state = "answered" => responses[1] = responseKey

\* I4. Each move into a final state appends exactly one event, in the same transaction.
I4_OneEventPerResolution ==
  /\ Len(events) = IF state \in FinalStates THEN 1 ELSE 0
  /\ state \in FinalStates => events[1] = state

\* I7. Repeating a request gets the same reply as the first time.
I7_SameReplyOnRepeat == \A c \in Callers : Cardinality(replies[c]) <= 1

\* I7. A reply tells the truth: it names the stored final state, and an answer
\* is reported as accepted only to the submission whose response was stored.
I7_ReplyMatchesStore ==
  \A c \in Callers : \A r \in replies[c] :
    /\ r.state = state
    /\ state \in FinalStates
    /\ (c \in Keys /\ r.ok) => responseKey = c

\* Liveness. A request that was sent is eventually answered: stored, or
\* refused with the final state (what the reply says is checked by I7).
EveryRequestGetsAReply == \A c \in Callers : (status[c] = "waiting") ~> (status[c] = "done")
=============================================================================
