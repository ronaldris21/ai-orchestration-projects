# One table of the round 2 measurements. Usage: metrics-table.py <captures>
import json,sys
A=['v0-baseline','control','a-frontend-design','b-impeccable','c-library','d-critic']; out={}
for a in A:
    P=json.load(open(f'{sys.argv[1]}/{a}/metrics.json'))['pages']; S=P['shots']
    m=lambda s,k:S.get(s,{}).get('measures',{}).get(k)
    cut=lambda pre,vp:sum((v.get('coverage') or {}).get('shortened',0) for k,v in S.items() if k.startswith(pre) and vp in k and k.endswith('light'))
    ok=[(v.get('coverage') or {}).get('ok') for v in S.values() if v.get('coverage')]
    out[a]={'firstRow':{s:[m(f'{s}@desktop-light','firstRowTop'),m(f'{s}@mobile-light','firstRowTop')] for s in ['projects-default','team-default','summary-week','detailed-week','weekly-week']},
     'dataShare':{s:[m(f'{s}@desktop-light','dataSharePct'),m(f'{s}@mobile-light','dataSharePct')] for s in ['projects-default','team-default','summary-week','detailed-week','weekly-week']},
     'sticking':{s:[(m(f'{s}@{v}','stickingOut') or {}).get('count') for v in('desktop-light','mobile-light')] for s in ['projects-large','team-large','summary-week','detailed-week','weekly-week']},
     'cut':{p:[cut(p,'desktop'),cut(p,'mobile')] for p in('projects','team','summary','detailed','weekly')},'coverageOk':f"{sum(1 for x in ok if x)}/{len(ok)}",
     'small':sum(v.get('smallTargets') or 0 for v in S.values()),'cls':max((v.get('measures') or {}).get('cls') or 0 for v in S.values()),
     'fonts':max((v.get('measures') or {}).get('fontSizes') or 0 for v in S.values()),
     'clicks':{k:v['clicks'] for k,v in P['flows'].items()},'js':P['firstLoadJs']}
json.dump(out,open(f'{sys.argv[2]}','w'),indent=1) if len(sys.argv)>2 else None
for a,v in out.items(): print(a,json.dumps(v))
