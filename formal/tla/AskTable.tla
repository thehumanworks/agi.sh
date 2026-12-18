------------------------------ MODULE AskTable ------------------------------
\* Generated from packages/protocol/src/ask-machine.ts by `task generate`.
\* Do not edit. Change the table in the code, then regenerate.

States == {"open", "answered", "expired", "cancelled"}
InitialState == "open"
FinalStates == {"answered", "expired", "cancelled"}
Operations == {"answer", "expire", "cancel"}

Transitions == {
  [from |-> "open", operation |-> "answer", to |-> "answered"],
  [from |-> "open", operation |-> "expire", to |-> "expired"],
  [from |-> "open", operation |-> "cancel", to |-> "cancelled"]
}
=============================================================================
