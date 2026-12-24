# Round 2 judging as markdown, from the score files.
import json
A=['control','a-frontend-design','b-impeccable','c-library','d-critic']; f=lambda r:f"{r['won']}-{r['tied']}-{r['lost']}"
P={p:json.load(open(f'round2/scores-{p}.json'))['result'] for p in ['projects','team','reports','pooled']}
print('| overall | '+' | '.join(A)+' | agreement (alpha) | flipped with order |\n|'+'---|'*8)
for p,r in P.items(): o=r['overall']; print(f"| {p} | "+' | '.join(f(o['arms'][a]) for a in A)+f" | {o['alpha']} | {o['flipped']} |")
print('\n| pooled, per criterion | '+' | '.join(A)+' | agreement (alpha) | flipped with order |\n|'+'---|'*8)
for c,o in P['pooled'].items(): print(f"| {c} | "+' | '.join(f(o['arms'][a]) for a in A)+f" | {o['alpha']} | {o['flipped']} |")
print()
for p,r in P.items():
    print(f"- {p}: "+', '.join(f"{a} {r['overall']['arms'][a]['vsControl']['p']} ({r['overall']['arms'][a]['vsControl']['ci95'][0]} to {r['overall']['arms'][a]['vsControl']['ci95'][1]})" for a in A[1:]))
