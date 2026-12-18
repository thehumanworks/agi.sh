---------------------------- MODULE WebhookOutbox ----------------------------
(***************************************************************************)
(* TLA-3 (release 2). Delivering events to one webhook subscription.       *)
(*                                                                         *)
(* Actors: the service, which keeps an outbox row per event and sends      *)
(* each with retries. The receiver, which answers a request with success,  *)
(* a temporary failure, 410 (stop sending to me) or 413 (this one is too   *)
(* large). The agent, which refreshes the subscription or unsubscribes.    *)
(* Time, which ages the subscription until it expires. The owner's access  *)
(* being revoked. A service restart, which forgets requests in flight.     *)
(*                                                                         *)
(* Backoff is left out: it changes when an attempt happens, not whether    *)
(* one may. PBT-15 checks the delays.                                      *)
(*                                                                         *)
(* Size checked: 2 events, 2 attempts each, 2 restarts, 1 refresh.         *)
(***************************************************************************)
EXTENDS Naturals, FiniteSets

CONSTANTS
  Events,       \* the events to deliver
  MaxAttempts,  \* requests allowed per event
  MaxRestarts,  \* restarts of the service
  MaxRefreshes, \* refreshes by the agent
  Bug           \* "none", or the seeded mistake to model

\* The seeded mistakes. WebhookOutbox.bugs.json names the invariant each one must break.
ASSUME Bug \in {
  "none",
  "send-without-recheck", \* a retry is sent without looking at the subscription again
  "id-per-attempt",       \* each attempt is given a fresh event ID
  "count-after-response", \* an attempt is counted when its response arrives, not before it is sent
  "ignore-stop",          \* 410 and 413 are treated like a temporary failure
  "keep-when-revoked"     \* events stay queued for an owner who has lost access
}

Responses == {"success", "failure", "410", "413"}

VARIABLES
  sub,      \* "active", "unsubscribed", "expired" or "gone"
  fresh,    \* whether the subscription was refreshed since it last aged
  access,   \* whether the owner still passes the access policy
  status,   \* per event: "absent", "pending", "acked" or "abandoned"
  attempts, \* per event: the stored count of attempts
  inflight, \* per event: a request is on the wire (held in memory)
  \* History.
  sent,          \* per event: requests really sent
  idsUsed,       \* per event: the event IDs those requests carried
  sentUnallowed, \* a request went out while the subscription could not be delivered to
  stopped,       \* per event: the receiver said to stop (410 for all, 413 for this one)
  sentAfterStop, \* a request went out for an event after the receiver said to stop
  restarts,
  refreshes

vars == <<sub, fresh, access, status, attempts, inflight, sent, idsUsed, sentUnallowed,
          stopped, sentAfterStop, restarts, refreshes>>

TypeOK ==
  /\ sub \in {"active", "unsubscribed", "expired", "gone"}
  /\ fresh \in BOOLEAN
  /\ access \in BOOLEAN
  /\ status \in [Events -> {"absent", "pending", "acked", "abandoned"}]
  /\ attempts \in [Events -> 0..MaxAttempts]
  /\ inflight \in [Events -> BOOLEAN]
  /\ sent \in [Events -> 0..(MaxAttempts + MaxRestarts + 1)]
  /\ \A e \in Events : idsUsed[e] \subseteq (Events \X (0..(MaxAttempts + MaxRestarts + 1)))
  /\ sentUnallowed \in BOOLEAN
  /\ stopped \in [Events -> BOOLEAN]
  /\ sentAfterStop \in BOOLEAN
  /\ restarts \in 0..MaxRestarts
  /\ refreshes \in 0..MaxRefreshes

Init ==
  /\ sub = "active"
  /\ fresh = TRUE
  /\ access = TRUE
  /\ status = [e \in Events |-> "absent"]
  /\ attempts = [e \in Events |-> 0]
  /\ inflight = [e \in Events |-> FALSE]
  /\ sent = [e \in Events |-> 0]
  /\ idsUsed = [e \in Events |-> {}]
  /\ sentUnallowed = FALSE
  /\ stopped = [e \in Events |-> FALSE]
  /\ sentAfterStop = FALSE
  /\ restarts = 0
  /\ refreshes = 0

\* I10: the only subscriptions a delivery may be attempted for.
Deliverable == sub = "active" /\ access

-----------------------------------------------------------------------------
\* An event happens and gets an outbox row.
Enqueue(e) ==
  /\ status[e] = "absent"
  /\ Deliverable
  /\ status' = [status EXCEPT ![e] = "pending"]
  /\ UNCHANGED <<sub, fresh, access, attempts, inflight, sent, idsUsed, sentUnallowed,
                 stopped, sentAfterStop, restarts, refreshes>>

\* The service sends a request. The attempt is counted before it goes out.
Send(e) ==
  /\ status[e] = "pending"
  /\ ~inflight[e]
  /\ attempts[e] < MaxAttempts
  /\ Deliverable \/ Bug = "send-without-recheck"
  /\ inflight' = [inflight EXCEPT ![e] = TRUE]
  /\ attempts' = IF Bug = "count-after-response" THEN attempts ELSE [attempts EXCEPT ![e] = @ + 1]
  /\ sent' = [sent EXCEPT ![e] = @ + 1]
  /\ idsUsed' = [idsUsed EXCEPT ![e] =
       @ \cup {<<e, IF Bug = "id-per-attempt" THEN sent[e] + 1 ELSE 0>>}]
  /\ sentUnallowed' = (sentUnallowed \/ ~Deliverable)
  /\ sentAfterStop' = (sentAfterStop \/ stopped[e])
  /\ UNCHANGED <<sub, fresh, access, status, stopped, restarts, refreshes>>

\* The receiver's answer arrives.
Respond(e, r) ==
  /\ inflight[e]
  /\ inflight' = [inflight EXCEPT ![e] = FALSE]
  /\ attempts' = IF Bug = "count-after-response" /\ attempts[e] < MaxAttempts
                   THEN [attempts EXCEPT ![e] = @ + 1]
                   ELSE attempts
  /\ CASE r = "success" ->
            /\ status' = [status EXCEPT ![e] = "acked"]
            /\ UNCHANGED <<sub, stopped>>
       [] r = "failure" ->
            UNCHANGED <<status, sub, stopped>>
       [] r = "410" ->
            /\ stopped' = [x \in Events |-> TRUE]
            /\ sub' = IF sub = "active" /\ Bug # "ignore-stop" THEN "gone" ELSE sub
            /\ UNCHANGED status
       [] r = "413" ->
            /\ stopped' = [stopped EXCEPT ![e] = TRUE]
            /\ status' = IF Bug = "ignore-stop" THEN status ELSE [status EXCEPT ![e] = "abandoned"]
            /\ UNCHANGED sub
  /\ UNCHANGED <<fresh, access, sent, idsUsed, sentUnallowed, sentAfterStop, restarts, refreshes>>

\* The service gives up on an event: out of attempts, or nothing may be sent any more.
Abandon(e) ==
  /\ status[e] = "pending"
  /\ ~inflight[e]
  /\ \/ attempts[e] >= MaxAttempts
     \/ sub # "active"
     \/ ~access /\ Bug # "keep-when-revoked"
  /\ status' = [status EXCEPT ![e] = "abandoned"]
  /\ UNCHANGED <<sub, fresh, access, attempts, inflight, sent, idsUsed, sentUnallowed,
                 stopped, sentAfterStop, restarts, refreshes>>

Unsubscribe ==
  /\ sub = "active"
  /\ sub' = "unsubscribed"
  /\ UNCHANGED <<fresh, access, status, attempts, inflight, sent, idsUsed, sentUnallowed,
                 stopped, sentAfterStop, restarts, refreshes>>

\* The agent refreshes the subscription, which puts off its expiry.
Refresh ==
  /\ sub = "active"
  /\ ~fresh
  /\ refreshes < MaxRefreshes
  /\ fresh' = TRUE
  /\ refreshes' = refreshes + 1
  /\ UNCHANGED <<sub, access, status, attempts, inflight, sent, idsUsed, sentUnallowed,
                 stopped, sentAfterStop, restarts>>

\* Time passes without a refresh.
Age ==
  /\ sub = "active"
  /\ fresh
  /\ fresh' = FALSE
  /\ UNCHANGED <<sub, access, status, attempts, inflight, sent, idsUsed, sentUnallowed,
                 stopped, sentAfterStop, restarts, refreshes>>

\* A subscription that was not refreshed in time expires.
Expire ==
  /\ sub = "active"
  /\ ~fresh
  /\ sub' = "expired"
  /\ UNCHANGED <<fresh, access, status, attempts, inflight, sent, idsUsed, sentUnallowed,
                 stopped, sentAfterStop, restarts, refreshes>>

Revoke ==
  /\ access
  /\ access' = FALSE
  /\ UNCHANGED <<sub, fresh, status, attempts, inflight, sent, idsUsed, sentUnallowed,
                 stopped, sentAfterStop, restarts, refreshes>>

\* The service restarts. Requests in flight are forgotten, and their answers never arrive.
Restart ==
  /\ restarts < MaxRestarts
  /\ restarts' = restarts + 1
  /\ inflight' = [e \in Events |-> FALSE]
  /\ UNCHANGED <<sub, fresh, access, status, attempts, sent, idsUsed, sentUnallowed,
                 stopped, sentAfterStop, refreshes>>

Next ==
  \/ \E e \in Events : Enqueue(e) \/ Send(e) \/ Abandon(e) \/ \E r \in Responses : Respond(e, r)
  \/ Unsubscribe \/ Refresh \/ Age \/ Expire \/ Revoke \/ Restart

Spec ==
  /\ Init
  /\ [][Next]_vars
  /\ \A e \in Events :
       /\ WF_vars(Send(e))
       /\ WF_vars(Abandon(e))
       /\ WF_vars(\E r \in Responses : Respond(e, r))

-----------------------------------------------------------------------------
\* I10. A delivery is attempted only for an active, unexpired subscription whose owner has access.
I10_OnlyWhenDeliverable == ~sentUnallowed

\* I10. Every attempt for one event carries the same event ID.
I10_SameEventId == \A e \in Events : Cardinality(idsUsed[e]) <= 1

\* I10. Attempts are bounded.
I10_AttemptsBounded == \A e \in Events : sent[e] <= MaxAttempts

\* I10. Nothing is sent for an event after the receiver answered 410 or 413.
I10_NoRetryAfterStop == ~sentAfterStop

\* Liveness. Every queued event is eventually acknowledged or abandoned, never stuck.
EveryEventSettles ==
  \A e \in Events : (status[e] = "pending") ~> (status[e] \in {"acked", "abandoned"})
=============================================================================
