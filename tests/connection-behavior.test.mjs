import test from 'node:test'
import assert from 'node:assert/strict'
import {outputCompatibilityErrors} from '../web/shared/model-capabilities.mjs'
test('connection switching preserves incompatible settings and reports each actionable error',()=>{
  const settings={size:'2048x2048',quality:'max',background:'transparent',customSize:true}
  const copy=structuredClone(settings)
  assert.equal(outputCompatibilityErrors('gpt-image-2.5-sunburst',settings).length,0)
  assert.equal(outputCompatibilityErrors('gpt-image-2',settings).length,2)
  assert.equal(outputCompatibilityErrors('gpt-image-1.5',settings).length,2)
  assert.deepEqual(settings,copy)
})
test('supported output parameters need no confirmation even on a different model',()=>{
  assert.deepEqual(outputCompatibilityErrors('gpt-image-2',{size:'1024x1024',quality:'high',background:'opaque'}),[])
})
test('custom selection unsupported by the new model is not silently converted to a standard size',()=>{
  assert.match(outputCompatibilityErrors('gpt-image-1.5',{size:'1024x1024',quality:'high',background:'transparent',customSize:true})[0],/自定义/)
})
