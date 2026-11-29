"""Growth model for the next edition (Bengaluru). Baseline = CampusFest 2025 dataset (final snapshot 20 Apr 2025)."""
import sys, json; import os; sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
from load import D
import pandas as pd
daily=D['daily'].drop_duplicates('activity_id'); people=D['people']; regs=D['regs']
hist=D['hist'].drop_duplicates('history_id'); chk=D['chk'].drop_duplicates('event_id')
ext=set(people[people.person_type=='external'].person_id)
v=chk[(chk.result=='admitted')&(chk.verification=='verified')&chk.person_id.isin(ext)]
vis=set(v.person_id)
regx=regs[regs.person_id.isin(ext)]
camp=D['campaigns'].set_index('campaign_id')
base={}
for cid,row in camp.iterrows():
    ident=people[(people.person_type=='external')&(people.first_campaign_id==cid)].person_id.nunique()
    r=regx[regx.campaign_id==cid].person_id
    vv=len(set(r)&vis); sp=daily[daily.campaign_id==cid].marketing_spend_inr.sum()
    base[cid]=dict(name=row.campaign_name,identified=ident,registered=r.nunique(),visitors=vv,spend=float(sp),
                   reg_rate=r.nunique()/ident, show_rate=vv/r.nunique(), cpv=sp/vv, cpi=sp/ident)
walkins=len(vis-set(regx.person_id))
tot=dict(identified=len(ext),campaign_identified=sum(b['identified'] for b in base.values()),registered=regx.person_id.nunique(),
         visitors=len(vis),walkins=walkins,spend=float(daily.marketing_spend_inr.sum()))
tot['cpv']=tot['spend']/tot['visitors']; tot['reg_rate']=tot['registered']/tot['campaign_identified']; tot['show_rate']=(tot['visitors']-walkins)/tot['registered']
E=0.30  # diminishing-returns elasticity: doubling a channel's volume raises its cost per attendee by 2^0.3-1 = 23%
CAPS={'base':{'C01':2.0,'C02':2.0,'C03':1.5,'C04':2.5,'C05':2.5,'C06':1.5,'C07':2.0},
      'stretch':{'C01':2.5,'C02':3.0,'C03':2.0,'C04':3.0,'C05':3.0,'C06':1.75,'C07':2.5}}
def spend_for(c,V):
    b=base[c]; return b['cpv']*V*(V/b['visitors'])**E if V>0 else 0.0
FLOORS={'C02':25000,'C03':10000}  # keep paid retargeting + pay-per-registration creators as an awareness layer
def vol_for_spend(c,S):
    lo,hi=0.0,10*base[c]['visitors']
    for _ in range(60):
        mid=(lo+hi)/2
        if spend_for(c,mid)<S: lo=mid
        else: hi=mid
    return lo
def allocate(budget,caps,step=5):
    V={c:0.0 for c in base}; S=0.0
    for c,f in FLOORS.items(): V[c]=vol_for_spend(c,f); S+=f
    while True:
        best=None
        for c in base:
            cap=caps[c]*base[c]['visitors']
            if V[c]+step>cap: continue
            m=spend_for(c,V[c]+step)-spend_for(c,V[c])
            if best is None or m<best[1]: best=(c,m)
        if best is None or S+best[1]>budget: break
        V[best[0]]+=step; S+=best[1]
    return V,S
scen={}
for name,budget,levers in [('base',300000,dict(show_uplift=0.04,react_rate=0.15,walkins=200,react_cost=15000,ops_cost=0)),
                           ('stretch',375000,dict(show_uplift=0.07,react_rate=0.22,walkins=350,react_cost=20000,ops_cost=0))]:
    paid_budget=budget-levers['react_cost']-10000  # ₹10k reserved for on-ground walk-in signage/booths
    V,S=allocate(paid_budget,CAPS[name])
    rows=[]
    for c in base:
        b=base[c]; vis0=V[c]
        # show-rate uplift applies to the registered->attended step (reminders, QR wallet pass, waitlist auto-promotion)
        sr=min(b['show_rate']+levers['show_uplift'],0.92)
        visitors=vis0*sr/b['show_rate']
        reg=vis0/b['show_rate']; ident=reg/b['reg_rate']
        rows.append(dict(cid=c,name=b['name'],identified=ident,registered=reg,visitors=visitors,spend=spend_for(c,vis0),scale=vis0/b['visitors'] if b['visitors'] else 0,
                         cpv=spend_for(c,vis0)/visitors if visitors else None,v2025=b['visitors'],cpv2025=b['cpv']))
    pastpool=tot['identified']  # everyone identified last edition (3,625)
    react_reg=pastpool*levers['react_rate']; react_vis=react_reg*min(0.77+levers['show_uplift'],0.92)
    rows.append(dict(cid='NEW1',name='Past-attendee reactivation (new)',identified=pastpool,registered=react_reg,visitors=react_vis,spend=levers['react_cost'],scale=None,cpv=levers['react_cost']/react_vis,v2025=0,cpv2025=None))
    rows.append(dict(cid='WALK',name='Walk-ins (on-ground)',identified=levers['walkins'],registered=0,visitors=levers['walkins'],spend=10000,scale=levers['walkins']/walkins,cpv=10000/levers['walkins'],v2025=walkins,cpv2025=None))
    df=pd.DataFrame(rows)
    scen[name]=dict(budget=budget,levers=levers,rows=df,total_visitors=df.visitors.sum(),total_spend=df.spend.sum(),
                    total_reg=df.registered.sum(),total_ident=df[df.cid!='NEW1'].identified.sum())
pd.set_option('display.width',250)
print('BASELINE 2025'); print(pd.DataFrame(base).T[['name','identified','registered','visitors','spend','reg_rate','show_rate','cpv','cpi']].to_string()); print(tot)
for n,s in scen.items():
    print(f"\n== {n.upper()} budget {s['budget']}: visitors {s['total_visitors']:.0f}  spend {s['total_spend']:.0f}  CPV {s['total_spend']/s['total_visitors']:.1f}  regs {s['total_reg']:.0f}  new identified {s['total_ident']:.0f}")
    print(s['rows'].round(2).to_string())
# capacity: peak-hour gate throughput needed
v2=v.copy(); v2['day']=v2.occurred_at.dt.date; v2['hr']=v2.occurred_at.dt.hour
first=v2.sort_values('occurred_at').drop_duplicates('person_id')
d1share=(first.day==first.day.min()).mean()
peak=v2.groupby(['day','hr']).size().max(); d1=v2[v2.day==v2.day.min()]; peak_share=d1.groupby('hr').size().max()/len(d1)
day_unique=v2.groupby('day').person_id.nunique()
print('\nday1 share of first admissions',round(d1share,3),'peak hour admissions',peak,'peak hour share of day1 admissions',round(peak_share,3), 'day uniques',day_unique.to_dict())
for n,s in scen.items():
    V=s['total_visitors']; ratio=V/tot['visitors']
    print(n,'expected day uniques',{str(k):round(x*ratio) for k,x in day_unique.items()},'peak-hour admissions',round(peak*ratio))
json.dump({'base2025':base,'tot':tot,'scen':{n:{**{k:v for k,v in s.items() if k!='rows'},'rows':s['rows'].to_dict('records')} for n,s in scen.items()}},open(os.path.join(os.path.dirname(os.path.abspath(__file__)),'model_out.json'),'w'),default=float,indent=1)

# ---- decomposition & reach for slides ----
d=D['daily'].drop_duplicates('activity_id'); imp=d.groupby('campaign_id').impressions.sum(); clk=d.groupby('campaign_id').clicks.sum()
for n,s in scen.items():
    r=s['rows']; ch=r[r.cid.str.startswith('C')]
    lev=s['levers']
    vis_noup=sum(row.registered*base[row.cid]['show_rate'] for row in ch.itertuples())
    uplift=ch.visitors.sum()-vis_noup
    realloc=vis_noup-sum(b['visitors'] for b in base.values())
    react=r[r.cid=='NEW1'].visitors.sum(); walk=r[r.cid=='WALK'].visitors.sum()-walkins
    imps=sum(row.identified*imp[row.cid]/base[row.cid]['identified'] for row in ch.itertuples())
    clicks=sum(row.identified*clk[row.cid]/base[row.cid]['identified'] for row in ch.itertuples())
    print(f"{n}: reallocation {realloc:+.0f}, show-rate uplift {uplift:+.0f}, reactivation {react:+.0f}, walk-ins {walk:+.0f} => total {s['total_visitors']-tot['visitors']:+.0f}; impressions needed {imps:,.0f}; clicks {clicks:,.0f}")
    for row in ch.itertuples(): print(f"   {row.name:22s} 2025 {row.v2025:4.0f} -> {row.visitors:6.0f}  spend {row.spend:8.0f}  delta {row.visitors-row.v2025:+.0f}")
