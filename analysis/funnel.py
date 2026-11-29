import sys; import os; sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
from load import D
import pandas as pd
pd.set_option('display.width',250); pd.set_option('display.max_columns',30)
daily=D['daily'].drop_duplicates('activity_id'); people=D['people']; inter=D['inter']; regs=D['regs']
hist=D['hist'].drop_duplicates('history_id'); chk=D['chk'].drop_duplicates('event_id')
ptype=people.set_index('person_id').person_type
for n,df in [('inter',inter),('regs',regs),('hist',hist),('chk',chk)]:
    print(n, df.person_id.map(ptype).value_counts(dropna=False).to_dict())
ext=set(people[people.person_type=='external'].person_id)
snap=pd.Timestamp('2025-04-20 23:59:59')
# visitors
v=chk[(chk.result=='admitted')&(chk.verification=='verified')&chk.person_id.isin(ext)&(chk.occurred_at<=snap)]
print('verified admitted ext events',len(v),'unique visitors',v.person_id.nunique())
print('admission events per visitor', v.groupby('person_id').size().value_counts().to_dict())
# visitors w/o registration
vreg=v.drop_duplicates('person_id')
print('visitors with reg', vreg.registration_id.notna().sum(), 'without', vreg.registration_id.isna().sum())
# manual vs scanner overlap
print('visitors by sources', v.groupby('person_id').source.apply(lambda s: '+'.join(sorted(set(s)))).value_counts().to_dict())
# denied/pending people later admitted?
bad=chk[~((chk.result=='admitted')&(chk.verification=='verified'))]
print('denied/pending persons who were also admitted', bad.person_id.isin(v.person_id).sum(), 'of', len(bad), 'ptypes', bad.person_id.map(ptype).value_counts().to_dict())
# registration latest status
hl=hist[hist.effective_at<=snap].sort_values(['registration_id','effective_at','history_id']).groupby('registration_id').tail(1)
regs_ext=regs[regs.person_id.isin(ext)]
print('ext people with registration', regs_ext.person_id.nunique())
hl=hl[hl.person_id.isin(ext)]
print('latest status ext', hl.status.value_counts().to_dict())
# show rate by status
vs=set(v.person_id)
hl['visited']=hl.person_id.isin(vs)
print(hl.groupby('status').visited.agg(['sum','count','mean']))
# per campaign funnel
camp=D['campaigns'][['campaign_id','campaign_name','channel','owner_name']]
dsum=daily.groupby('campaign_id')[['impressions','clicks','reported_reach','landing_page_sessions','registration_starts','marketing_spend_inr']].sum()
idp=people[people.person_type=='external'].groupby('first_campaign_id').person_id.nunique().rename('identified')
rg=regs_ext.groupby('campaign_id').person_id.nunique().rename('registered')
conf=hl[hl.status=='confirmed'].groupby('campaign_id').person_id.nunique().rename('confirmed_now')
canc=hl[hl.status=='cancelled'].groupby('campaign_id').person_id.nunique().rename('cancelled_now')
# visitors attributed by registration campaign
reg_c=regs_ext.set_index('person_id').campaign_id
vv=pd.Series(list(vs)); vatt=vv.map(reg_c).fillna('UNATTR').value_counts().rename('visitors_regattr')
# visitors attributed by first touch
ft=people.set_index('person_id').first_campaign_id
vft=vv.map(ft).fillna('NONE').value_counts().rename('visitors_firsttouch')
t=camp.set_index('campaign_id').join([dsum,idp,rg,conf,canc,vatt,vft])
t['ctr%']=t.clicks/t.impressions*100
t['reg/ident%']=t.registered/t.identified*100
t['visit/reg%']=t.visitors_regattr/t.registered*100
t['cost/reg']=t.marketing_spend_inr/t.registered
t['cost/visitor']=t.marketing_spend_inr/t.visitors_regattr
print(t.round(1).to_string())
print('UNATTR visitors', vatt.get('UNATTR'), 'NONE first-touch', vft.get('NONE'))
print('total spend', daily.marketing_spend_inr.sum())
# first campaign vs reg campaign mismatch
m=regs_ext.merge(people[['person_id','first_campaign_id']],on='person_id')
print('reg campaign != first campaign', (m.campaign_id!=m.first_campaign_id).sum())
# interaction opt outs by campaign
print(inter[inter.event_type=='opted_out'].groupby('campaign_name').size())
print(inter.groupby(['campaign_name','event_type']).person_id.nunique().unstack(fill_value=0))
