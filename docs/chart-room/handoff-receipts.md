# Proposal for receiver-written handoff receipts

**Decision pending with Val. Section 3c is deferred.** The Board records preparation. Chart Room displays “Prepared, not sent” and keeps the next move with the sender. Copying the instruction for relay preserves that state.

A future contract could allow the recipient’s authenticated daemon session to append a receipt bound to the Board task, handoff ID, recipient and echoed marker. The daemon would derive the receiver and session ID from the authenticated connection and assign a durable record ID and timestamp. The Board would check project access, reject mismatched or superseded handoffs and treat a repeated receipt as the same event.

Receipt would establish delivery. A later receiver-authored decision referencing that receipt would record acceptance, requested changes or decline. Each event would enter prospective replay at its own revision. Historical frames would retain the state known at the time.

Val decides whether to authorize this task-contract change. The proposal adds no writable receipt field or endpoint.
