import test from 'node:test'
import assert from 'node:assert/strict'
import {createQueueControl,fitDelivery,validateDelivery,defaultDelivery,latestSubjectResults,exportName,recipeSettings} from '../web/src/workflow.mjs'
import {runSubjectTasks} from '../web/src/subjectTasks.mjs'
import {sanitizeWorkspace,recoverWorkspace} from '../web/shared/project-schema.mjs'
const regions=[1,2,3,4].map(label=>({id:`r${label}`,label}))
const tick=()=>new Promise(resolve=>setTimeout(resolve,5))
test('pause drains active requests; resume dispatches remaining; stop does not abort in-flight work',async()=>{
  const control=createQueueControl(),started=[],gates=[]
  const work=runSubjectTasks({regions,control,onUpdate(){},processSubject:async r=>{started.push(r.id);await new Promise(resolve=>gates.push(resolve))}})
  await tick();assert.equal(started.length,2)
  control.pause();gates.splice(0).forEach(resolve=>resolve());await tick();assert.equal(started.length,2)
  control.resume();await tick();assert.equal(started.length,4)
  control.stop();gates.splice(0).forEach(resolve=>resolve());const outcomes=await work
  assert.equal(Object.values(outcomes).filter(x=>x.status==='succeeded').length,4)
})
test('stop while paused marks only unsubmitted subjects stopped and preserves completed attempts',async()=>{
  const control=createQueueControl();control.pause();let calls=0
  const work=runSubjectTasks({regions,control,onUpdate(){},processSubject:async()=>{calls++}})
  await tick();control.stop();const outcomes=await work
  assert.equal(calls,0);assert.equal(Object.values(outcomes).every(x=>x.status==='stopped' && x.attempts.length===0),true)
})
test('retry appends attempts, preserves errors, result references and immutable stage snapshots',async()=>{
  const snapshots=[]
  const prior=await runSubjectTasks({regions:regions.slice(0,1),onUpdate:u=>snapshots.push(u),processSubject:async()=>{throw new Error('模拟超时')}})
  const old=structuredClone(prior)
  const next=await runSubjectTasks({regions:regions.slice(0,1),previousOutcomes:prior,attemptContext:r=>({parameters:{quality:'high'},region:r}),onUpdate:u=>snapshots.push(u),processSubject:async(r,i,stage)=>{await stage('请求处理中');await stage('保存结果');return {resultIds:['result-2']}}})
  assert.deepEqual(prior,old);assert.equal(next.r1.attempts.length,2);assert.equal(next.r1.attempts[0].error,'模拟超时')
  assert.equal(next.r1.attempts[1].status,'succeeded');assert.deepEqual(next.r1.attempts[1].resultIds,['result-2'])
  assert.ok(snapshots.some(x=>x.outcomes.r1.stage==='请求处理中'));assert.equal(snapshots[0].outcomes.r1.status,'pending')
})
test('delivery uses contain scaling, exact centering and explicit bounds; never stretches',()=>{
  const box=fitDelivery(200,400,defaultDelivery)
  assert.equal(box.width/box.height,.5);assert.equal(box.x*2+box.width,1024);assert.equal(box.y*2+box.height,1024)
  assert.ok(box.y>=48);assert.throws(()=>validateDelivery({...defaultDelivery,margin:512}),/边距/)
  assert.throws(()=>validateDelivery({...defaultDelivery,width:8192,height:8192}),/像素/)
  assert.throws(()=>validateDelivery({...defaultDelivery,occupancy:0}),/占比/)
})
test('latest successful subject results remain in one group; old attempts remain in history',()=>{
  const history=[{id:'a',taskGroupId:'g',subjectId:'s',createdAt:'2026-09-17T01:00:00Z'},{id:'b',taskGroupId:'g',subjectId:'s',parentResultId:'a',createdAt:'2026-09-17T02:00:00Z'},{id:'c',taskGroupId:'g',subjectId:'s2',createdAt:'2026-09-17T01:00:00Z'}]
  assert.deepEqual(latestSubjectResults(history).map(x=>x.id),['b','c']);assert.equal(history.length,3)
})
test('export names are safe, stable numbered, collision-free; recipes only keep editable settings',()=>{
  const used=new Set(),item={subjectNumber:7,background:'transparent'}
  assert.equal(exportName('{项目名}_{主体}_{背景}',item,'交付',0,used),'交付_主体07_透明.png')
  assert.equal(exportName('{项目名}_{主体}_{背景}',item,'交付',0,used),'交付_主体07_透明_2.png')
  assert.ok(!exportName('../{项目名}',item,'a/b',0).includes('/'))
  const settings=recipeSettings({prompt:'保真',quality:'high',apiKey:'secret',connection:{apiKey:'secret'},delivery:{...defaultDelivery,apiKey:'secret'},customSizeDraft:{width:'1024',height:'1024',apiKey:'secret'}})
  assert.equal(JSON.stringify(settings).includes('secret'),false)
})
test('projects retain trash, recipe, layout, lineage and attempts; interrupted attempts never silently succeed',()=>{
  const value=sanitizeWorkspace({trash:[{id:'v1',afterUrl:'data:image/png;base64,AA=='}],recipes:[{id:'recipe',name:'测试配方',settings:{prompt:'保存',apiKey:'secret'}}],delivery:defaultDelivery,history:[{id:'v2',parentResultId:'v1',parameters:{quality:'max'}}],subjectRuns:{g:{taskGroupId:'g',outcomes:{r1:{status:'running',attempts:[{id:'a',status:'failed',error:'旧错误'},{id:'b',status:'running'}]},r2:{status:'stopped',attempts:[]}}}}})
  const recovered=recoverWorkspace(value)
  assert.equal(recovered.trash.length,1);assert.equal(recovered.history[0].parentResultId,'v1');assert.equal(recovered.delivery.margin,48)
  assert.equal(JSON.stringify(recovered).includes('secret'),false)
  assert.equal(recovered.subjectRuns.g.outcomes.r1.attempts[1].status,'interrupted');assert.equal(recovered.subjectRuns.g.outcomes.r1.attempts[0].error,'旧错误')
  assert.equal(recovered.subjectRuns.g.outcomes.r2.status,'stopped')
})
test('queue checkpoint writes are serialized, and later requests cannot bypass persistence',async()=>{
  let writes=0,maxWrites=0
  await runSubjectTasks({regions,onUpdate:async()=>{writes++;maxWrites=Math.max(maxWrites,writes);await tick();writes--},processSubject:async(r,i,stage)=>{await stage('请求处理中');await stage('保存结果')}})
  assert.equal(maxWrites,1)
})
test('imported recipes discard nested credentials and reject malformed delivery settings',async()=>{
  const {importRecipes,builtInRecipes}=await import('../web/src/workflow.mjs')
  const input={schemaVersion:1,recipes:[{...builtInRecipes[0],settings:{...builtInRecipes[0].settings,apiKey:'secret',connection:{apiKey:'secret'}}}]}
  const imported=importRecipes(input)
  assert.equal(imported.length,1);assert.equal(JSON.stringify(imported).includes('secret'),false);assert.notEqual(imported[0].id,'stickers')
  assert.throws(()=>importRecipes({schemaVersion:1,recipes:[{name:'坏格式',settings:{prompt:'x'}}]}),/不支持/)
  assert.throws(()=>importRecipes({...input,recipes:[{...input.recipes[0],settings:{...input.recipes[0].settings,delivery:{...defaultDelivery,enabled:true,margin:9999}}}]}),/边距/)
})
test('a persistence failure wakes paused workers instead of deadlocking the queue',async()=>{
  const control=createQueueControl();let release,active=0
  const gate=new Promise(resolve=>{release=resolve})
  const run=runSubjectTasks({regions,control,onUpdate:async update=>{if(Object.values(update.outcomes).some(item=>item.stage==='保存结果'))throw new Error('磁盘写入失败')},processSubject:async(r,i,stage)=>{active++;await gate;if(i===0)await stage('保存结果')}})
  await tick();assert.equal(active,2);control.pause();release()
  await assert.rejects(run,/磁盘写入失败/)
  assert.equal(control.stopped,true);assert.equal(active,2)
})
