import json,os,random,shutil,subprocess,sys
# Usage: critic-kit.py <work dir with cap/ and an empty crit-final-key/>
R=sys.argv[1]; B=os.path.dirname(os.path.abspath(__file__))
arms=['v0-baseline','control','a-frontend-design','b-impeccable','c-library','d-critic']; rng=random.SystemRandom(); key={}
def row(files,out,w='+append'):
    subprocess.run(['magick',*files,'-background','#787878','-gravity','NorthWest','-splice','10x0' if w=='+append' else '0x10',w,out],check=True)
for page in ['projects','team','reports']:
    k=json.load(open(f'{B}/kit-{page}.json')); names=rng.sample(range(100,1000),6); key[page]={str(n):a for n,a in zip(names,arms)}
    for n,a in key[page].items():
        d=f'{R}/crit-final/{page}/{n}'; os.makedirs(d); miss=[]
        for name,sc in k['scenes']:
            f=f'{R}/cap/{a}/screens/{sc}.png'
            shutil.copy(f,f'{d}/{name}.png') if os.path.exists(f) else miss.append(sc)
        ims=[]
        for p in k['phone']:
            f=f'{R}/cap/{a}/screens/{p}.png'
            if os.path.exists(f): ims.append(f)
            else: miss.append(p)
        row(ims,f'{d}/phone.png')
        for name,fl in k['strips']:
            src=f'{R}/cap/{a}/flows/{fl}.mp4'
            if not os.path.exists(src): miss.append(fl); continue
            L=float(subprocess.check_output(['ffprobe','-v','error','-show_entries','format=duration','-of','csv=p=0',src])); fr=[]
            for i in range(4):
                t=f'{R}/crit-final/_f{i}.png'; subprocess.run(['ffmpeg','-y','-loglevel','error','-ss',str(L*(.3+.6*i/3)),'-i',src,'-frames:v','1','-vf','scale=960:-2',t],check=True); fr.append(t)
            subprocess.run(['magick','-background','#787878','(',fr[0],fr[1],'-splice','10x10','+append',')','(',fr[2],fr[3],'-splice','10x10','+append',')','-append',f'{d}/flow-{name}.png'],check=True)
        print(page,a if miss else '',miss,len(os.listdir(d)))
for i in range(4): os.remove(f'{R}/crit-final/_f{i}.png')
json.dump(key,open(f'{R}/crit-final-key/key.json','w'))
