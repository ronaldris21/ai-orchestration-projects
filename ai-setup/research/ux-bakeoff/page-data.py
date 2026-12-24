# Writes page/data.json from the round 1 results. The ai-setup section is filled from AI below.
import json, os
R=os.path.dirname(os.path.abspath(__file__)); sc=json.load(open(R+'/scores-round1.json'))['result']['overall']['arms']
PR='https://github.com/ronaldris21/ai-orchestration-projects/pull/'
A=[('v0','Today','v0-baseline'),('control','Plain build','control'),('a','A: frontend-design','a-frontend-design'),('b','B: Impeccable','b-impeccable'),('c','C: ready-made parts','c-library'),('d','D: critic loop','d-critic')]
full={i:f for i,_,f in A}; new=['control','a','b','c','d']; nm={i:n for i,n,_ in A}
bars=sorted(({'id':i,**{k:sc[full[i]][k] for k in('won','tied','lost')},'s':sc[full[i]]['strength']} for i in new),key=lambda x:-x['s'])
tok={'control':157991,'a':145342,'b':147153,'c':131283,'d':224586}
data=dict(
 title='The plain build came first: no design tool beat it in this test',
 lead='Five builders redesigned the calendar from the same brief. My recommendation is the plain build, with two ideas borrowed later from A and B. The choice is yours, and only the design you pick gets merged. Pick any two designs and a screen to compare them.',
 pair=['control','a'], arms=[{'id':i,'name':n} for i,n,_ in A],
 missing=["v0/F1","v0/F2","v0/F4","v0/F5","v0/phonepick","v0/picker","v0/zoom"],
 screens=[
  dict(id='week',name='Week',note='A normal week with a running timer. All the data is made up.'),
  dict(id='picker',name='Date picker',note='The new date field, open.'),
  dict(id='busy',name='Busy week',note='No builder saw this week. Look at Wednesday, and at five overlapping entries on Thursday.'),
  dict(id='packed',name='Packed day',note='14 entries in one day. No builder saw this day.'),
  dict(id='short',name='Very short entries',note='5-minute entries beside longer ones. None of the five gets every case right.'),
  dict(id='empty',name='Empty week'),dict(id='dark',name='Dark'),
  dict(id='phone',name='Phone, week',phone=True),dict(id='phonepick',name='Phone, date picker',phone=True),
  dict(id='zoom',name='Zoomed out'),
  dict(id='F1',name='Video: last week',video=True,note='Open the date picker and jump to last week.'),
  dict(id='F2',name='Video: pick a week',video=True,note='Pick a week in another month.'),
  dict(id='F3',name='Video: day and back',video=True,note='Switch to a day, move between days, and go back.'),
  dict(id='F4',name='Video: add an entry',video=True,note='Click an empty slot and save a new entry.'),
  dict(id='F5',name='Video: keyboard only',video=True,note='Use the date picker without a mouse.')],
 sections=[
  dict(title='Blind judges put the plain build first, with A and B too close to call',
   text=['Three kinds of judge compared unnamed screenshots, left against right: a person who bills by the hour, a design lead and an accessibility reviewer. The question was which one to ship to a paying customer today. Every pair was judged in both orders, and a judge who changed their mind with the order counts as a tie.'],
   bars=[{k:b[k] for k in('id','won','tied','lost')} for b in bars],
   after=['Out of 12 comparisons per design. The lead over A and B is within the noise. C and D are clearly behind. All 18 trick questions were answered correctly: an identical pair, a pair with a hidden defect, and a new design against today\'s calendar.']),
  dict(title='What each design does best, and what holds it back',cards=[
   dict(id='control',title='Plain build',text=['Best at staying readable: durations show on overlaps, and it cuts the fewest texts in the busy week.','Held back by overlapping names cut to a few letters, heavy hour lines, no visible add button, and project names missing on mid-length entries.'],href=PR+'205',link='Pull request 205'),
   dict(id='a',title='A: frontend-design',text=['Best first impression: it won all 12 comparisons on what the eye sees first. Colored bars under each day show which projects took the time.','Held back by short entries sliced in half, and a 3-hour entry that turns into a grey "2 entries" box after a 5-minute one.'],href=PR+'204',link='Pull request 204'),
   dict(id='b',title='B: Impeccable',text=['Tidiest toolbar, with the full date range, the current time in the margin and an add button on each day.','Held back by missing durations on short and overlapping entries, even in the roomy day view.'],href=PR+'206',link='Pull request 206'),
   dict(id='c',title='C: ready-made parts',text=['Used the fewest tokens, and today is easy to spot.','Held back by an add dialog whose End field runs off the edge. It also adds the most code to download and a new library to maintain.'],href=PR+'207',link='Pull request 207'),
   dict(id='d',title='D: critic loop',text=['Clearest zoom level, and it tells you when the next hidden entry starts.','Held back by the large add buttons and the extra strip that its own critic asked for. It can also save overlapping time without a warning.'],href=PR+'211',link='Pull request 211')]),
  dict(title='The measurements barely separate them',
   text=['All five pass every gate set before the test: contrast, target size, keyboard use, all five tasks, no layout jumps, and a date picker that opens in about 50 ms. One accessibility problem remains on every screen, today\'s included: the account menu, which already has its own ticket.'],
   table=dict(arms=True,head=['Design','Calendar\'s share of the screen','Entry texts cut, normal week','Entry texts cut, busy week','Page code to download','New library'],rows=[
    ['Today','61%','23 of 53','38 of 83','268 KB','none'],['Plain build','75%','8 of 38','13 of 72','276 KB','none'],['A: frontend-design','73%','5 of 36','19 of 82','285 KB','none'],['B: Impeccable','75%','8 of 35','23 of 76','277 KB','none'],['C: ready-made parts','74%','15 of 42','20 of 73','302 KB','react-day-picker'],['D: critic loop','73%','8 of 40','16 of 70','277 KB','none']]),
   after=['Entry texts are counted on desktop and phone together.']),
  dict(title='Every design still has bugs to fix before it can merge',
   text=['An independent reviewer read each design\'s code without knowing which approach made it. The worst one is in D: an entry that overlaps another in a different week is saved with no warning.'],
   table=dict(arms=True,head=['Design','Must fix','Smaller','5-minute entries beside longer ones'],rows=[
    ['Plain build','2','5','A 30-minute entry disappears into "2 entries"'],['A: frontend-design','2','5','A 3-hour and a 30-minute entry disappear, and one is half covered'],['B: Impeccable','1','7','Three short entries lie on top of each other'],['C: ready-made parts','2','6','A 30-minute entry disappears into "2 entries"'],['D: critic loop','4','3','A 30-minute entry is labeled "short", and three lie on top of each other']])),
  dict(title='The critic loop cost the most, and CI time is the same for all',
   costs=[dict(name='Text written by the AI, in tokens',rows=[dict(id=i,v=tok[i],label=f'{round(tok[i]/1000)}k') for i in new])],
   table=dict(arms=True,head=['Design','Build','Calendar tests','Tests','Visual checks','Critique rounds'],rows=[
    ['Today','10 s','7 s','19','73 s','none'],['Plain build','10 s','12 s','33','86 s','none'],['A: frontend-design','12 s','13 s','28','87 s','none'],['B: Impeccable','11 s','11 s','28','87 s','its own tool'],['C: ready-made parts','11 s','10 s','26','87 s','none'],['D: critic loop','10 s','11 s','31','86 s','2, with 16 findings']]),
   after=['D includes its two critics. This corrects the token counts I gave you earlier (203k to 249k), which were not real totals. The extra visual-check time comes from retrying the 12 calendar pictures that a redesign is expected to change. It goes away once the new pictures are approved.','Building took 36 to 61 minutes per design, but the Mac was busy and restarted once, so don\'t compare those times.']),
  dict(id='AI'),
  dict(title='What this test can\'t tell you',list=['Each approach was built once. That is enough to pick a screen, and not enough to prove that a tool is better or worse.','All five got the same detailed brief, so the test can\'t say how much of the result comes from the brief itself.','The judges are AI models looking at pictures. They agree only weakly with each other on the overall choice (0.29 on a scale where 1 is full agreement), so your own eye counts for more.','The judges disagreed with themselves on 6 of 30 pairs when left and right were swapped.','My own check for "every entry is drawn at the right time" missed entries that were never drawn. The code reviewers found those.']),
  dict(title='When you pick one',text=['Tell me the letter, or "plain". Its must-fix bugs get fixed first, then it goes through normal review, testing and the full CI, and only that one merges. The other pull requests get closed.','The calendar has changed a little since this test started: clicking the running entry now opens a dialog, and there are time format settings. "Today" here is the version from before that, the same one all five started from. The design you pick will need both changes merged in.','If you pick the plain build, I suggest two follow-ups once it\'s in: the project color bars from A and the add button on each day from B.']),
 ])
AI=json.load(open(R+'/page-ai.json')) if os.path.exists(R+'/page-ai.json') else None
data['sections']=[x for s in data['sections'] for x in ((AI or []) if s.get('id')=='AI' else [s])]
json.dump(data,open(R+'/page/data.json','w'),ensure_ascii=False,indent=1); print(len(data['sections']),'sections')
