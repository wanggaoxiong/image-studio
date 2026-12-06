import test from 'node:test'
import assert from 'node:assert/strict'
import {countInterrupted} from '../web/src/recoverySummary.mjs'
test('ordinary restore has no persistent warning',()=>{
  assert.equal(countInterrupted({taskStatus:'idle'}),0)
  assert.equal(countInterrupted({subjectRuns:{x:{outcomes:{a:{status:'succeeded'},b:{status:'failed'}}}}}),0)
})
test('interrupted subject count spans queues without double-counting workspace flag',()=>{
  assert.equal(countInterrupted({taskStatus:'interrupted',subjectRuns:{x:{outcomes:{a:{status:'interrupted'},b:{status:'succeeded'}}},y:{outcomes:{c:{status:'interrupted'}}}}}),2)
  assert.equal(countInterrupted({taskStatus:'interrupted'}),1)
})
test('retry completion removes stale interruption warning',()=>{
  assert.equal(countInterrupted({taskStatus:'idle',subjectRuns:{x:{outcomes:{a:{status:'succeeded',attempts:[{status:'interrupted'}]}}}}}),0)
})
