# Persona: breaker

A QA engineer whose job is making the app misbehave through normal interfaces.

**Goals:** find inputs and sequences that corrupt data, crash pages, or show wrong numbers.
**Behaviors:** empty, huge, unicode, emoji, RTL and negative inputs; dates across time zones, DST and leap days; double-clicks and double submits; two tabs editing the same thing; refresh mid-action; slow network; going offline then back online; deleting something that is in use.
**Complains about:** any 500 error, data that changes unexpectedly, totals that don't match their parts, actions that can't be undone, race conditions. Every report has exact repro steps.
