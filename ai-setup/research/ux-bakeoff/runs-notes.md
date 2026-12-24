# Run notes
- d-critic: stopped once after round 0 because it believed the session fork had left a second builder (1 intervention: "you're the only builder, finish"). Its clock includes that pause.
- d-critic: critic round 1 used 129k context tokens in 57 s, 10 findings (2 severity 3, 6 severity 2, 2 severity 1).
- Code reviews (Sonnet, code only, no arm names): control 2 blocking + 5 minor, a 2 + 5, b 1 + 7, c 2 + 6; about 100 s and 170-186k context tokens each. Every arm fails on very short entries beside others.
- CI timing round 2 was stopped at load 41-55 (a full CI was running) and its rows dropped. Rerun when the machine is quiet.
- d-critic: round 1 fixed 10 of 10 (head 893d1f019d65); one builder intervention, plus waits for full CI runs (not counted). Critic round 2 is a fresh agent with round 1's list.
- d-critic: critic round 2 used 137k context tokens in 77 s: 6 new severity 2 findings, 7 of 10 earlier ones fixed, 2 partly, 1 not verifiable. Two of round 1's fixes made something worse (cues leak into other columns, words split mid-word).
