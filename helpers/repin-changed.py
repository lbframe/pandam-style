# Repin pins equal to HEAD's content for files changed in the work tree; print the entries to review.
import subprocess,hashlib,re
g=lambda *a:subprocess.run(['git',*a],capture_output=True).stdout
ch=[f for f in g('diff','--name-only','HEAD').decode().split() if not f.startswith('agentdoc/')]
old={f:hashlib.sha256(g('show','HEAD:'+f)).hexdigest() for f in ch}
p='agentdoc/agentdoc.config.yaml';L=open(p).read().split('\n');keys={}
for i in range(len(L)-1):
    m=re.match(r'\s+- path: (.*)',L[i])
    if m and m.group(1) in old and old[m.group(1)] in L[i+1]:
        f=m.group(1);L[i+1]=L[i+1].replace(old[f],hashlib.sha256(open(f,'rb').read()).hexdigest())
        k=i
        while not re.match(r'\s+key:',L[k]):k-=1
        keys.setdefault(L[k].strip(),[]).append(f.split('/')[-1])
open(p,'w').write('\n'.join(L))
for k,v in keys.items():print(k,v)
