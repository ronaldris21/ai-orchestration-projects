# Writes page/data.json for both rounds. Round 1's sections come from round1/page-data.json; the ai-setup section from page-ai-2.json.
import json,os
R=os.path.dirname(os.path.abspath(__file__)); J=lambda f:json.load(open(f'{R}/{f}'))
r1=J('round1/page-data.json'); M=J('round2/metrics.json'); C=J('round2/critique.json')
PR='https://github.com/ronaldris21/ai-orchestration-projects/pull/'
full={'v0':'v0-baseline','control':'control','a':'a-frontend-design','b':'b-impeccable','c':'c-library','d':'d-critic'}; nm={a['id']:a['name'] for a in r1['arms']}; new=['control','a','b','c','d']
def bars(f):
    r=J(f)['result']['overall']['arms']; return [dict(id=i,won=r[full[i]]['won'],tied=r[full[i]]['tied'],lost=r[full[i]]['lost']) for i in sorted(new,key=lambda i:-r[full[i]]['strength'])]
S=lambda id,name,note='',**k:dict(id=id,name=name,note=note,**k)
pages=[
 dict(id='projects',name='Projects',screens=[S('p-list','List','Made-up data that no builder saw.'),S('p-many','45 projects','One project has 372 hours, and some names are very long.'),S('p-member','As a plain member'),S('p-nomatch','No match'),S('p-create','Create project'),S('p-dark','Dark'),S('p-phone','Phone',phone=True),S('p-phonemany','Phone, 45 projects',phone=True),S('P1','Video: create',"Create a project.",video=True),S('P2','Video: archive and undo','Search, archive a project and bring it back: 8 clicks today, 3 in every new design.',video=True)]),
 dict(id='team',name='Team',screens=[S('t-list','List','Made-up people, with two invites waiting.'),S('t-many','27 people'),S('t-member','As a plain member'),S('t-alone','Only you'),S('t-dark','Dark'),S('t-phone','Phone',phone=True),S('t-phonemany','Phone, 27 people','In A, names and emails are cut until people look the same.',phone=True),S('T1','Video: invite','Invite someone and copy the link.',video=True),S('T2','Video: change a role','Make a member an admin.',video=True)]),
 dict(id='reports',name='Reports',screens=[S('r-week','Summary, week'),S('r-month','Summary, month','Look at the day labels under the chart.'),S('r-year','Summary, year'),S('r-client','By client'),S('r-empty','No time in range'),S('r-detailed','Detailed'),S('r-weekly','Weekly'),S('r-dark','Dark'),S('r-phone','Phone, summary',phone=True),S('r-phonefilters','Phone, filters',phone=True),S('r-phonedetailed','Phone, detailed',"In today's version the durations are off the screen.",phone=True),S('r-phoneweekly','Phone, weekly',phone=True),S('R1','Video: change dates','Switch the report to last month.',video=True),S('R2','Video: filter','Filter by a client and clear it.',video=True),S('R3','Video: three reports','Summary, then Detailed, then Weekly.',video=True)]),
 dict(id='calendar',name='Calendar',screens=r1['screens'])]
A=[(i,nm[i]) for i in ['v0']+new]; px=lambda i,s:' / '.join(str(x) for x in M[full[i]]['firstRow'][s])
avg=lambda i,p:f"{C[full[i]][p]['avg']:.1f}"
t1={'control':157991,'a':145342,'b':147153,'c':131283,'d':224586}; t2={'control':217942,'a':212348,'b':199252,'c':216247,'d':283377+18809}
bug=J('round2/rating/bug-table.json'); BV={'v0':'today',**{i:full[i] for i in new}}
def cnt(i,sev): return sum(1 for b in bug if b['verdicts'][BV[i]]['v']=='yes' and (i=='v0' or not b['verdicts'][BV[i]].get('inherited')) and b['severity']==sev)
inh=lambda i:sum(1 for b in bug if b['verdicts'][BV[i]].get('inherited') and b['verdicts'][BV[i]]['v']=='yes')
old=[s for s in r1['sections'] if not s['title'].startswith(('For ai-setup','Five checks','When you pick','What this test',"The critic loop cost"))]
data=dict(title='D won Projects, Team and Reports. The plain build won the calendar.',
 lead='Five builders redesigned four pages of the app from the same brief, each with a different design approach. My recommendation is D for Projects, Team and Reports, and the plain build for the calendar. The choice is yours, and only what you pick gets merged. Pick a page, a screen and any two designs to compare them.',
 start='projects',pair=['v0','d'],arms=r1['arms'],missing=r1['missing']+['v0/r-phonefilters'],pages=pages,
 sections=[
  dict(title='Blind judges put D first on all three new pages',
   text=['Three kinds of judge compared unnamed screenshots, left against right: a person who bills by the hour, a design lead and an accessibility reviewer. The question was which one to ship to a paying customer today. Every pair was judged in both orders, and a judge who changed their mind with the order counts as a tie. Each design has 12 comparisons per page.'],
   groups=[dict(title='Projects',bars=bars('round2/scores-projects.json')),dict(title='Team',bars=bars('round2/scores-team.json')),dict(title='Reports',bars=bars('round2/scores-reports.json')),dict(title='Calendar',bars=bars('scores-round1.json'))],
   after=['D won 33 of its 36 comparisons on the new pages. Its lead is clear on Projects and Reports, and less certain on Team. All 72 trick questions across both rounds were answered correctly: an identical pair, a pair with a hidden defect, and a new design against today\'s page.']),
  dict(title='What each design does best on the new pages, and what holds it back',cards=[
   dict(id='d',title='D: critic loop',text=['Starts the lists highest on the page, shows long names in full, and offers a next step when a search finds nothing.','Held back by a missing page title on the phone, a search hint that gets cut off, and a "copied" message that covers its own button.'],href=PR+'211',link='Pull request 211'),
   dict(id='b',title='B: Impeccable',text=['Steady everywhere, with previous and next arrows on every report.','Held back by chart patterns that don\'t match their legend, a missing year on past dates, and long names cut on desktop.'],href=PR+'206',link='Pull request 206'),
   dict(id='control',title='Plain build',text=['Keeps every project and person readable in full. Second on Projects.','Last on Reports: the month chart\'s day labels run into each other and the legend is cut. On the phone, controls push the lists far down.'],href=PR+'205',link='Pull request 205'),
   dict(id='c',title='C: ready-made parts',text=['Second on Team, with clear columns and an invite message that names the person.','Held back on the phone: filters cut to "All clien", chart dates that overlap, and a red icon with no label for removing someone.'],href=PR+'207',link='Pull request 207'),
   dict(id='a',title='A: frontend-design',text=['Fits the whole team on the first screen on desktop, and its role menu explains each role.','Last on Team: on the phone, names and emails are cut until people look the same. In Reports, a bar for 46% looks full.'],href=PR+'204',link='Pull request 204')]),
  dict(title='A second critique agrees on D, but it had an advantage',
   text=['One fresh critic per page scored all six versions side by side, without knowing which was which, on 12 points from 1 to 5. D was built with help from a critic that used this same list, so this score favors D. The blind judges above didn\'t use the list.'],
   table=dict(arms=True,head=['Design','Projects','Team','Reports'],rows=[[n]+[avg(i,p) for p in('projects','team','reports')] for i,n in A])),
  dict(title='Your data starts higher on the page, except in two phone lists',
   text=['Distance from the top of the screen to the first row of data, in pixels, on desktop and phone. Lower is better. On the phone, the plain build and A push the Projects list lower than it is today.'],
   table=dict(arms=True,head=['Design','Projects','Team','Summary report','Detailed report','Weekly report'],rows=[[n]+[px(i,s) for s in('projects-default','team-default','summary-week','detailed-week','weekly-week')] for i,n in A]),
   after=['All versions finish all seven tasks, and the automatic accessibility scan found no new kind of problem in any design. The scan can\'t see everything: reading the code turned up new keyboard problems, such as a Tab order that jumps in narrow reports in all five, and lost focus after removing a filter in four. One gate isn\'t fully met by any of them: on a phone, the 31 day bars of the month chart are too narrow to tap comfortably. I first told you only A had a small target left, and that was wrong.','C\'s reports download about 20 KB more code than the others. The other four are within 4 KB of each other.']),
  dict(title='No design is ready to merge yet',
   text=['Reviewers found 23 different bugs in the code. A second agent then looked for every one of them in every version, by reading the code, so these counts can be compared.'],
   table=dict(arms=True,head=['Design','New, serious','New, medium','New, small','Already in today\'s app'],rows=[[n]+([str(cnt(i,s)) for s in('high','medium','low')]+[str(inh(i))] if i!='v0' else ['none','none','none',str(sum(1 for b in bug if b['verdicts']['today']['v']=='yes'))]) for i,n in A]),
   after=['Two serious bugs are in all five: after you invite an admin, the next invite also starts as admin; and in the share chart, "Other" counts time twice when entries have several tags. My brief asked for "Other" without covering that case. D and B can also pull the cursor out of the search box after archiving, and A\'s message box keeps taking the focus.']),
  dict(title='D costs about 40% more AI output than the plain build',
   costs=[dict(name='Text written by the AI for all four pages, in tokens',rows=[dict(id=i,v=t1[i]+t2[i],label=f'{round((t1[i]+t2[i])/1000)}k') for i in sorted(new,key=lambda i:t1[i]+t2[i])])],
   after=['D includes its critics, two rounds each time. Build times aren\'t shown because the builders had to wait for other work on the Mac.']),
  dict(id='AI'),
  dict(title='What this test can\'t tell you',list=['Each approach was built once per round, by one agent. Projects, Team and Reports come from the same build, so D\'s three wins count as one good run, not three.','D came fourth of five on the calendar with the same method. There, its critic asked for things that made the page worse. One more build could change the order again.','The judges are AI models looking at pictures. They agreed fairly well on Reports and Projects, and hardly at all on Team.','The bug table comes from reading code. Nobody has tried every bug in the running app.','The plain builder read the calendar results before it started round 2, because its instructions arrived late. It didn\'t see anyone\'s work, and it still came last on Reports.']),
  dict(title='When you pick',text=['You can pick one design for all four pages, or mix them: for example D for the lists and reports, and the plain build for the calendar. The calendar lives in its own files, so mixing looks doable. The shared date field would need some extra work.','What you pick then gets its bugs fixed and the newest app changes merged in. After normal review, testing and the full CI, only that gets merged.'],
   fold=dict(label='Calendar round in detail',sections=old)),
 ])
ai=J('page-ai-2.json') if os.path.exists(R+'/page-ai-2.json') else []
data['sections']=[x for s in data['sections'] for x in (ai if s.get('id')=='AI' else [s])]
json.dump(data,open(R+'/page/data.json','w'),ensure_ascii=False,indent=1); print(len(data['sections']),'sections',[s['title'] for s in old])
