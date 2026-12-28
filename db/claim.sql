INSERT INTO runs(project_id,day,started,lease_id,expires,result)
SELECT id, ?2 / 86400, ?2, ?3, ?2+60,
 CASE WHEN max(coalesce(last_app,0),last_probe)+interval_s<=?2 THEN 'pending' ELSE 'skipped' END
FROM projects WHERE id=?1 AND enabled=1
AND NOT EXISTS(SELECT 1 FROM runs WHERE project_id=?1 AND day=(?2 / 86400)-1 AND result='pending' AND expires>?2)
ON CONFLICT(project_id,day) DO UPDATE SET started=excluded.started,lease_id=excluded.lease_id,
 expires=excluded.expires,result=excluded.result
WHERE runs.result='pending' AND runs.expires<=?2
RETURNING result,lease_id;
