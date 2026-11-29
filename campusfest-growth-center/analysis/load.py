import pandas as pd
import os
F=os.path.join(os.path.dirname(os.path.abspath(__file__)),'..','data','Attendee_Dataset.xlsx')
names={'campaigns':'Campaigns','daily':'Daily Marketing','people':'People','inter':'Interest and Engagement','regs':'Registrations','hist':'Registration History','chk':'Check-ins','targets':'Targets'}
D={k:pd.read_excel(F,sheet_name=v) for k,v in names.items()}
