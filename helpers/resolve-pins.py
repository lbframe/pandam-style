# Resolve conflicts that differ only by sha256; keeps ours, prints the others.
import re,sys
for p in sys.argv[1:]:
    s=open(p).read();bad=0
    def f(m):
        global bad
        a,b=m.group(1),m.group(2);n=lambda x:re.sub(r'sha256: \w+','',x)
        if n(a)!=n(b):
            bad+=1;print('DIFF',p,'\n',a,'----\n',b);return m.group(0)
        return a
    s=re.sub(r'<<<<<<< [^\n]*\n(.*?)=======\n(.*?)>>>>>>> [^\n]*\n',f,s,flags=re.S);open(p,'w').write(s);print(p,'left',bad)
