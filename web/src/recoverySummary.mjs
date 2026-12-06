export function countInterrupted(workspace = {}) {
  return Object.values(workspace.subjectRuns || {}).reduce((count,run)=>
    count+Object.values(run.outcomes || {}).filter(item=>item.status==='interrupted').length,0) || (workspace.taskStatus==='interrupted'?1:0)
}
