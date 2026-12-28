import sqlite3, pathlib
c=sqlite3.connect(':memory:')
c.execute('PRAGMA foreign_keys=ON')
sql=lambda name:pathlib.Path('db/'+name+'.sql').read_text()
c.executescript(sql('001'))
for p in 'ab':
 c.execute('insert into projects(id,token_digest,enrolled,last_probe) values(?,?,0,0)',(p,p*64))
claim=lambda t,k:c.execute(sql('claim'),('a',t,k)).fetchone()
assert claim(119*3600,'s')==('skipped','s')
assert claim(432000,'x')==('pending','x')
assert claim(432001,'dup') is None
assert claim(432061,'y')==('pending','y')
finish=lambda k:c.execute(sql('finish'),('a',5,k,'ok',1000,432062)).fetchone()
assert finish('x') is None and finish('y')==('ok',) and finish('y') is None
assert c.execute('select last_probe from projects order by id').fetchall()==[(432062,),(0,)]
assert claim(518400,'z')==('skipped','z')
c.execute("update projects set last_app=950000 where id='a'")
assert claim(960000,'w')==('skipped','w')
plan=c.execute("explain query plan select day,result from runs where project_id=? order by day desc limit 14",('a',)).fetchall()
assert 'SEARCH' in str(plan) and 'TEMP B-TREE' not in str(plan)
c.execute("delete from projects where id='a'")
assert not c.execute('select * from runs').fetchall()
print('SQLite checks passed including lease fencing, activity, isolation, index and cascade')
# Model a future page using an already-authorized list of project IDs.
for size in (1,10,50):
 ids=[f'p{i}' for i in range(size)]
 c.executemany('insert or ignore into projects(id,token_digest,enrolled,last_probe) values(?,?,0,0)',[(p,p.zfill(64)) for p in ids])
 params=','.join('?' for _ in ids)
 seen=[]
 c.set_trace_callback(seen.append)
 rows=c.execute(f'select id,last_app,last_probe from projects where id in ({params})',ids).fetchall()
 histories=c.execute(f'select project_id,day,result from runs where project_id in ({params}) and day>=?',ids+[0]).fetchall()
 c.set_trace_callback(None)
 assert len(rows)==size and len(seen)==2
 print(size,'authorized fixture projects:',len(seen),'SELECTs')
