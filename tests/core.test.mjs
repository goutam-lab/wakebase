import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {pathToFileURL} from 'node:url'
import {spawnSync} from 'node:child_process'
import {handle,probe} from '../src/probe.mjs'
import {change,redact} from '../src/cli.mjs'
const env={WAKEBASE_URL:'https://example.supabase.co',WAKEBASE_PUBLISHABLE_KEY:'sb_publishable_fixture',CRON_SECRET:'s'.repeat(40)}
function makeFixture(t,root='app',pkg={type:'module',dependencies:{next:'16','@supabase/supabase-js':'2'}},cfg=null){
 const cwd=fs.mkdtempSync(path.join(os.tmpdir(),'wb-'))
 t.after(()=>fs.rmSync(cwd,{recursive:true,force:true}))
 const p=f=>path.join(cwd,f)
 if(root)fs.mkdirSync(p(root),{recursive:true})
 if(pkg!==null)fs.writeFileSync(p('package.json'),typeof pkg==='string'?pkg:JSON.stringify(pkg))
 if(cfg!==null)fs.writeFileSync(p('vercel.json'),typeof cfg==='string'?cfg:JSON.stringify(cfg))
 const run=(extraEnv={},...args)=>spawnSync(process.execPath,[path.resolve('src/cli.mjs'),...args],{cwd,encoding:'utf8',env:{...process.env,...extraEnv}})
 return{cwd,p,run}
}
test('no authorization means zero reads',async()=>{
 let calls=0
 const res=await handle(new Request('https://example.org'),env,()=>calls++)
 assert.equal(res.status,401);assert.equal(calls,0)
})
for(const [status,body,expected,count] of [[200,[{id:1}],'ok',1],[200,[],'unexpected',1],[307,[],'unexpected',1],[403,[],'denied',1],[429,[],'rate_limited',1],[503,[],'upstream',2]]){
 test(status+' '+expected,async()=>{
 let calls=0
 const result=await probe(env,async()=>{calls++;return Response.json(body,{status})})
 assert.equal(result,expected);assert.equal(calls,count)
 })
}
for(const root of ['app','src/app']) test(root+' install lifecycle',async t=>{
 const cfg={crons:[{path:'/other',schedule:'0 0 * * *'}]}
 const {p,run}=makeFixture(t,root,{type:'module',dependencies:{next:'16','@supabase/supabase-js':'2'}},cfg)
 const file=p(root+'/api/wakebase/route.js')
 const preview=run({},'init')
 assert.equal(preview.status,0);assert(!fs.existsSync(file))
 assert.match(preview.stdout,/\+\+\+ Create /);assert.match(preview.stdout,/~~~ Update vercel\.json/)
 assert.equal(run({},'init','--apply').status,0)
 const orig=fs.readFileSync(file,'utf8')
 assert.deepEqual(Object.keys(await import(pathToFileURL(file).href)).sort(),['GET','dynamic','runtime'])
 assert.equal(run({},'init','--apply').status,0)
 assert.equal(JSON.parse(fs.readFileSync(p('vercel.json'))).crons.length,2)
 fs.appendFileSync(file,'// custom')
 assert.equal(run({},'remove','--apply').status,1)
 fs.writeFileSync(file,orig)
 assert.equal(run({},'remove','--apply').status,0)
 assert.deepEqual(JSON.parse(fs.readFileSync(p('vercel.json'))),cfg)
})
test('wrong token never calls Supabase',async()=>{
 let n=0
 const res=await handle(new Request('https://example.org',{headers:{authorization:'Bearer '+'x'.repeat(40)}}),env,()=>n++)
 assert.equal(n,0);assert.equal(res.status,401)
})
test('valid token returns no-store and no record',async()=>{
 const res=await handle(new Request('https://example.org',{headers:{authorization:'Bearer '+env.CRON_SECRET}}),env,async()=>Response.json([{id:1}]))
 assert.equal(res.status,200);assert.equal(res.headers.get('cache-control'),'no-store')
 assert.deepEqual(await res.json(),{result:'ok'})
})
test('redact masks bearer and supabase keys',()=>{
 const out=redact('Authorization: Bearer secret123 key=sb_publishable_abc CRON_SECRET=supersecret')
 assert(!out.includes('secret123'))
 assert(!out.includes('sb_publishable_abc'))
 assert(!out.includes('supersecret'))
 assert.match(out,/\[REDACTED\]/)
})
test('malformed configs and ambiguous root fail before edits',async t=>{
 const badJson=makeFixture(t,'app',{type:'module',dependencies:{next:'16','@supabase/supabase-js':'2'}},'{bad')
 assert.equal(badJson.run({},'init','--apply').status,1)
 assert.match(badJson.run({},'init').stderr,/invalid vercel\.json/)
 const badPkg=makeFixture(t,'app','{bad')
 assert.equal(badPkg.run({},'init').status,1)
 assert.match(badPkg.run({},'init').stderr,/invalid package\.json/)
 const bothRoots=makeFixture(t,'app')
 fs.mkdirSync(bothRoots.p('src/app'),{recursive:true})
 assert.equal(bothRoots.run({},'init').status,1)
 assert.match(bothRoots.run({},'init').stderr,/exactly one app or src\/app/)
})
test('symlinked config or route is refused',async t=>{
 const {p,run}=makeFixture(t,'app')
 const target=p('real.json')
 fs.writeFileSync(target,'{}')
 try{
  fs.symlinkSync(target,p('vercel.json'))
 }catch(e){
  if(e.code==='EPERM')return t.skip('symlinks require elevated privileges on this Windows host')
  throw e
 }
 const res=run({},'init')
 assert.equal(res.status,1)
 assert.match(res.stderr,/refuses symbolic links/)
})
test('unsupported next.config is rejected on init and flagged by doctor',async t=>{
 for(const snippet of [
  'export default { output: "export" }',
  'export default { basePath: "/docs" }',
  'export default { trailingSlash: true }',
  'export default { pageExtensions: ["ts", "tsx"] }'
 ]){
  const {p,run}=makeFixture(t,'app')
  fs.writeFileSync(p('next.config.mjs'),snippet)
  const res=run({},'init')
  assert.equal(res.status,1)
  assert.match(res.stderr,/unsupported next\.config\.mjs/)
 }
 const {p,run}=makeFixture(t,'app')
 fs.writeFileSync(p('next.config.mjs'),'export default { rewrites: async () => [] }')
 const ok=run({},'init','--apply')
 assert.equal(ok.status,0)
 assert.match(ok.stdout,/Warning: rewrites detected/)
})
test('interrupted write rolls back partial files and empty directories',async t=>{
 const origCwd=process.cwd()
 const cwd=fs.mkdtempSync(path.join(os.tmpdir(),'wb-int-'))
 t.after(()=>{process.chdir(origCwd);fs.rmSync(cwd,{recursive:true,force:true})})
 fs.writeFileSync(path.join(cwd,'vercel.json'),'{"crons":[]}\n')
 process.chdir(cwd)
 let writes=0
 assert.throws(()=>change([
  ['app/api/wakebase/route.js','export const runtime="nodejs"\n'],
  ['vercel.json','{"crons":[{"path":"/api/wakebase","schedule":"0 9 * * *"}]}\n']
 ],{
  apply:true,
  writeFile:(...args)=>{writes++;if(writes===2)throw new Error('simulated crash');return fs.writeFileSync(...args)}
 }),/simulated crash/)
 assert(!fs.existsSync(path.join(cwd,'app/api/wakebase/route.js')))
 assert(!fs.existsSync(path.join(cwd,'app')))
 assert.equal(fs.readFileSync(path.join(cwd,'vercel.json'),'utf8'),'{"crons":[]}\n')
})
test('doctor explains known and unknown states without leaking secrets',async t=>{
 const {run}=makeFixture(t,'app')
 assert.equal(run({},'init','--apply').status,0)
 const cleanEnv={CRON_SECRET:'s'.repeat(40),WAKEBASE_URL:'https://abc123.supabase.co',WAKEBASE_PUBLISHABLE_KEY:'sb_publishable_test123'}
 const ok=run(cleanEnv,'doctor')
 assert.equal(ok.status,0)
 assert.match(ok.stdout,/Known: local integration intact/)
 assert.match(ok.stdout,/Unknown: scheduled execution/)
 assert.match(ok.stdout,/CRON_SECRET: known valid locally/)
 assert(!ok.stdout.includes('s'.repeat(40)))
 assert(!ok.stdout.includes('sb_publishable_test123'))
 const bad=run({CRON_SECRET:'short',WAKEBASE_URL:'http://bad/',WAKEBASE_PUBLISHABLE_KEY:'anon'},'doctor')
 assert.equal(bad.status,0)
 assert.match(bad.stdout,/CRON_SECRET: known invalid locally/)
 assert.match(bad.stdout,/WAKEBASE_URL: known invalid locally/)
 assert.match(bad.stdout,/WAKEBASE_PUBLISHABLE_KEY: known invalid locally/)
})
