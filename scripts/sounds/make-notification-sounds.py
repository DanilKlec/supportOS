"""Synthesizes SupportOS notification sounds as WAV files.

Usage: python3 make-notification-sounds.py OUT_DIR
Then encode each to MP3 (128 kbit/s) with ffmpeg, matching loudness to about
-19 dB mean / -3 dB peak, and copy them to public/sounds/notifications.
"""
import numpy as np, wave, sys, os
OUT=sys.argv[1] if len(sys.argv)>1 else '.'
os.makedirs(OUT, exist_ok=True)
SR=44100
rng=np.random.default_rng(7)
def t(d): return np.arange(int(SR*d))/SR
def env(n, attack=0.003, decay=0.3):
    x=np.arange(n)/SR
    a=np.minimum(1, x/attack)
    return a*np.exp(-x/decay)
def modal(f, parts, dur, attack=0.002, detune=0.0):
    x=t(dur); out=np.zeros_like(x)
    for r,a,d in parts:
        ff=f*r*(1+detune*rng.uniform(-1,1))
        if ff>12000: continue
        out+=a*np.sin(2*np.pi*ff*x+rng.uniform(0,6.28))*env(len(x),attack,d)
    return out
def mallet(dur=0.012, lo=2000, hi=6000, amp=0.15):
    n=int(SR*dur); w=rng.standard_normal(n)
    # crude bandpass via FFT
    F=np.fft.rfft(w); fr=np.fft.rfftfreq(n,1/SR); F[(fr<lo)|(fr>hi)]=0
    w=np.fft.irfft(F,n); w/=np.abs(w).max()+1e-9
    return amp*w*env(n,0.0005,dur/4)
def place(track, sig, at):
    sig=sig.copy(); n=min(len(sig),int(0.04*SR)); sig[-n:]*=np.linspace(1,0,n)**2
    i=int(at*SR); end=i+len(sig)
    if end>len(track): track=np.concatenate([track,np.zeros(end-len(track))])
    track[i:end]+=sig; return track
def sweep(f0,f1,dur,decay,sweep_t=None):
    x=t(dur); st=sweep_t or dur
    f=f0*(f1/f0)**np.minimum(1,x/st)
    ph=2*np.pi*np.cumsum(f)/SR
    return np.sin(ph)*env(len(x),0.002,decay)
def reverb(x, mix=0.12, room=0.5):
    out_l=np.zeros(len(x)+int(SR*1.2)); out_r=out_l.copy()
    src=np.concatenate([x,np.zeros(int(SR*1.2))])
    def comb(sig,dl,g):
        y=np.zeros_like(sig); d=int(dl*SR)
        for i in range(0,len(sig),d):
            pass
        # vectorized via repeated adds
        y=sig.copy(); k=1; amp=g
        while amp>0.01 and k*d<len(sig):
            y[k*d:]+=amp*sig[:-k*d]; k+=1; amp*=g
        return y
    def allpass(sig,dl,g):
        d=int(dl*SR); y=np.zeros_like(sig); buf=np.zeros_like(sig)
        y=-g*sig.copy(); y[d:]+= sig[:-d]*(1-g*g)
        return y
    combsL=[0.0297,0.0371,0.0411,0.0437]; combsR=[0.0313,0.0353,0.0427,0.0451]
    g=0.72*room/0.5 if room<0.7 else 0.8
    wl=sum(comb(src,d,g) for d in combsL)/4; wr=sum(comb(src,d,g) for d in combsR)/4
    wl=allpass(allpass(wl,0.005,0.6),0.0017,0.6); wr=allpass(allpass(wr,0.0053,0.6),0.0019,0.6)
    # damp highs a bit
    k=np.ones(6)/6; wl=np.convolve(wl,k,'same'); wr=np.convolve(wr,k,'same')
    L=src*(1-mix)+wl*mix; R=src*(1-mix)+wr*mix
    return np.stack([L,R],1)
def finish(x, name, mix=0.12, room=0.5):
    x=x.copy(); n=min(len(x)//3,int(0.25*SR)); x[-n:]*=np.linspace(1,0,n)**2
    st=reverb(x,mix,room)
    # trim tail
    a=np.abs(st).max(1); thr=a.max()*10**(-48/20); last=np.nonzero(a>thr)[0][-1]+int(0.02*SR)
    st=st[:last]; n=len(st); fade=int(0.03*SR); st[-fade:]*=np.linspace(1,0,fade)[:,None]
    st/=np.abs(st).max()*1.12
    d=(st*32767).astype('<i2')
    with wave.open(os.path.join(OUT, f'{name}.wav'),'wb') as w:
        w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR); w.writeframes(d.tobytes())
MAR=[(1,1,0.32),(3.93,0.3,0.09),(9.23,0.08,0.03)]
GLASS=[(1,1,0.9),(2.76,0.45,0.45),(5.40,0.2,0.2),(8.93,0.08,0.1)]
BELL=[(0.5,0.25,1.2),(1,1,0.9),(1.19,0.45,0.6),(1.56,0.3,0.45),(2.0,0.35,0.4),(2.51,0.15,0.25),(3.0,0.1,0.2)]
def note(f,partset,dur=1.4,mal=True,amp=1):
    s=amp*modal(f,partset,dur,detune=0.001)
    if mal: s=place(s, mallet(amp=0.08*amp), 0)
    return s
# 1 bubble
s=np.zeros(1); s=place(s,0.9*sweep(320,1050,0.09,0.035,0.03),0); s=place(s,0.7*sweep(520,1500,0.08,0.03,0.025),0.075); finish(s,'bubble',0.1)
# 2 marimba two-note
s=np.zeros(1); s=place(s,note(880,MAR),0); s=place(s,note(1318.5,MAR),0.095); finish(s,'marimba',0.14)
# 3 glass ping
s=note(1760,GLASS,2.2,amp=0.9); finish(s,'glass',0.16,0.6)
# 4 drop
s=np.zeros(1); s=place(s,sweep(650,1500,0.12,0.05,0.022),0); finish(s,'drop',0.18,0.6)
# 5 knock
KN=[(1,1,0.045),(2.27,0.5,0.03),(4.1,0.2,0.015)]
k1=place(modal(420,KN,0.15),mallet(0.01,800,4000,0.4),0)
s=np.zeros(1); s=place(s,k1,0); s=place(s,0.85*k1,0.12); finish(s,'knock',0.08)
# 6 bell
s=note(1568,BELL,2.6,amp=0.8); finish(s,'bell',0.15,0.6)
# 7 FM chord
def fm(f,dur=0.9,idx=2.0,decay=0.45):
    x=t(dur); I=idx*np.exp(-x/0.12)
    return np.sin(2*np.pi*f*x+I*np.sin(2*np.pi*f*x))*env(len(x),0.003,decay)
s=np.zeros(1)
for i,f in enumerate([1046.5,1318.5,1568]): s=place(s,0.6*fm(f),i*0.045)
finish(s,'chord',0.14)
# 8 ping
s=place(modal(2093,[(1,1,0.25),(2,0.18,0.1),(3,0.05,0.05)],0.5,attack=0.004),mallet(0.006,3000,9000,0.06),0); finish(s,'ping',0.12)
# 9 rise
s=np.zeros(1)
for i,f in enumerate([1174.7,1480,1760]): s=place(s,note(f,MAR,0.7),i*0.075)
finish(s,'rise',0.14)
# 10 soft two-note
def soft(f,dur=0.7):
    x=t(dur); return (np.sin(2*np.pi*f*x)+0.25*np.sin(2*np.pi*2*f*x)+0.06*np.sin(2*np.pi*3*f*x))*env(len(x),0.012,0.22)
s=np.zeros(1); s=place(s,soft(784),0); s=place(s,soft(1174.7),0.12); finish(s,'soft',0.15,0.6)
# 12 pluck (Karplus-Strong)
def ks(f,dur=0.8,damp=0.996):
    n=int(SR*dur); p=int(SR/f); buf=rng.uniform(-1,1,p); buf=np.convolve(buf,np.ones(4)/4,'same'); buf-=buf.mean(); out=np.zeros(n)
    for i in range(n):
        out[i]=buf[i%p]; buf[i%p]=damp*0.5*(buf[i%p]+buf[(i+1)%p])
    out-=np.convolve(out,np.ones(200)/200,'same'); return out*env(n,0.003,0.5)
s=np.zeros(1); s=place(s,ks(659.3),0); s=place(s,ks(987.8),0.1); finish(s,'pluck',0.12)
# 13 chime: short, bright two-note blend of marimba and glass
CHIME=[(1,1,0.28),(2.0,0.22,0.12),(3.93,0.18,0.06),(5.40,0.05,0.04)]
s=np.zeros(1)
s=place(s,note(784,CHIME,0.9,amp=0.85),0)
s=place(s,note(1046.5,CHIME,1.0,amp=1.0),0.085)
finish(s,'chime',0.13)
print('ok')
