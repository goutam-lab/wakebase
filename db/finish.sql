UPDATE runs SET result=?4,duration_ms=?5
WHERE project_id=?1 AND day=?2 AND lease_id=?3 AND expires>?6 AND result='pending'
AND ?4 NOT IN ('skipped','pending')
RETURNING result;
