# Repin entries whose pin equals the reviewed content of one parent of the merge, for files both sides changed.
import subprocess,hashlib,sys,re
g=lambda *a:subprocess.run(['git',*a],capture_output=True).stdout
p='agentdoc/agentdoc.config.yaml';L=open(p).read().split('\n');n=0
parents=sys.argv[1:];cache={}
def h(f):
    if f not in cache:
        cache[f]=(hashlib.sha256(open(f,'rb').read()).hexdigest(),[hashlib.sha256(g('show',f'{r}:{f}')).hexdigest() for r in parents])
    return cache[f]
for i in range(len(L)-1):
    m=re.match(r'\s+- path: (.*)',L[i]);s=re.match(r'(\s+sha256: )(\w+)',L[i+1])
    if not(m and s):continue
    cur,ps=h(m.group(1))
    if s.group(2)==cur:continue
    if s.group(2) in ps:
        L[i+1]=s.group(1)+cur;n+=1
        k=i
        while not re.match(r'\s+key:',L[k]):k-=1
        print(L[k].strip(),m.group(1))
    else:print('LEFT',m.group(1),i)
open(p,'w').write('\n'.join(L));print(n)
