export const subjectStatusLabels = { pending:'待处理', running:'处理中', succeeded:'成功', failed:'失败', interrupted:'已中断', stopped:'已停止' }
export function selectFailedSubjects(regions, outcomes) { return regions.map(region => ({...region,selected:outcomes[region.id]?.status === 'failed'})) }
export function selectUnfinishedSubjects(regions, outcomes) { return regions.map(region => ({...region,selected:['failed','interrupted','pending','stopped'].includes(outcomes[region.id]?.status)})) }
// Checkpoints are awaited before requests and after results. Stopping never aborts an in-flight cloud request.
export async function runSubjectTasks({regions,processSubject,onUpdate,concurrency=2,control,previousOutcomes={},attemptContext=()=>({})}) {
  const startedAt = Date.now()
  const outcomes = Object.fromEntries(regions.map(region => [region.id,{status:'pending',label:region.label,error:'',attempts:[...(previousOutcomes[region.id]?.attempts || [])]}]))
  let next=0, broken=false
  const stopForError=()=>{broken=true;control?.stop()}
  let publishing = Promise.resolve()
  const publish = () => {
    const items=Object.values(outcomes)
    const snapshot={outcomes:structuredClone(outcomes),completed:items.filter(x=>x.status==='succeeded').length,failed:items.filter(x=>x.status==='failed').length,running:items.filter(x=>x.status==='running').length,stopped:items.filter(x=>x.status==='stopped').length,total:regions.length,startedAt}
    const interrupted = items.filter(x => x.status === 'interrupted').length
    if (interrupted) snapshot.interrupted = interrupted
    const operation=publishing.then(()=>onUpdate(snapshot))
    publishing=operation.catch(()=>{});return operation
  }
  await publish()
  const worker=async()=>{
    while(!broken && next<regions.length){
      if(control && !await control.wait()) break
      if(broken || next>=regions.length) break
      const index=next++, region=regions[index], result=outcomes[region.id]
      const attempt={...attemptContext(region),id:globalThis.crypto.randomUUID(),startedAt:Date.now(),status:'running',stage:'准备素材',error:''}
      Object.assign(result,{status:'running',stage:'准备素材',startedAt:attempt.startedAt});result.attempts.push(attempt)
      try{await publish()}catch(error){stopForError();throw error}
      try{
        const output=await processSubject(region,index,async stage=>{result.stage=stage;attempt.stage=stage;try{await publish()}catch(error){stopForError();throw error}},attempt.id)
        // Partial delivery is terminal, not a failed task eligible for a paid retry.
        const receipt = output?.receipt
        const stage = receipt?.partial ? `部分完成 · 已保存 ${receipt.savedCount}/${receipt.requestedCount} 张` : '已保存'
        const completed = { status:'succeeded', stage, ...(receipt ? { receipt } : {}) }
        Object.assign(result, completed, {error:''})
        Object.assign(attempt, completed, {resultIds:output?.resultIds || []})
      } catch (error) {
        const status = error.code === 'CANCELLED' ? 'stopped' : error.code === 'JOB_UNCONFIRMED' ? 'interrupted' : 'failed'
        const failure = { status, error: error?.message || '处理失败', errorCode: error.code || '' }
        Object.assign(result, failure); Object.assign(attempt, failure)
        if (status === 'interrupted') control?.stop()
      }
      result.finishedAt=Date.now();attempt.finishedAt=result.finishedAt
      try{await publish()}catch(error){stopForError();throw error}
    }
  }
  const workers=await Promise.allSettled(Array.from({length:Math.min(Math.max(1,concurrency),regions.length)},worker))
  const failed=workers.find(x=>x.status==='rejected');if(failed) throw failed.reason
  for(const result of Object.values(outcomes)) if(result.status==='pending') Object.assign(result,{status:'stopped',stage:'未提交',error:'剩余任务已停止；可手动选择后继续。'})
  await publish();return outcomes
}
