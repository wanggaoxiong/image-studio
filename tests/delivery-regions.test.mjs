import test from 'node:test'
import assert from 'node:assert/strict'
import {defaultDelivery,resolveDelivery,fitDelivery,recipeSettings,resultSource,validateDelivery} from '../web/shared/workflow.mjs'
import {containRegion,drawnRegion,subjectPrompt} from '../web/shared/subject-regions.mjs'
import {sanitizeWorkspace,recoverWorkspace} from '../web/shared/project-schema.mjs'
import {templateMigrationKey,migrateProjectTemplates,emptyLibrary} from '../web/shared/template-library.mjs'

test('wide and tall subject crops use a single scale and remain fully visible',()=>{
  for(const region of [{x:.1,y:.1,w:.8,h:.1},{x:.1,y:.1,w:.1,h:.8}]){
    const crop=containRegion(region,1200,800,120,120)
    assert.equal(crop.dw/crop.width,crop.dh/crop.height)
    assert.ok(crop.dx>=0&&crop.dy>=0&&crop.dx+crop.dw<=120&&crop.dy+crop.dh<=120)
    assert.ok(crop.dx>0||crop.dy>0)
  }
})
test('dragging in either direction clamps to normalized original coordinates',()=>{
  assert.deepEqual(drawnRegion({x:.8,y:.7},{x:.2,y:.3}),{x:.2,y:.3,w:.8-.2,h:.7-.3})
  assert.deepEqual(drawnRegion({x:-.1,y:.2},{x:2,y:.5}),{x:0,y:.2,w:1,h:.3})
})
test('delivery resolves per image without changing generation settings or fixed defaults',()=>{
  const fixed={...defaultDelivery,enabled:true,width:640,height:480,margin:20}
  assert.equal(resolveDelivery(fixed,2048,2048).width,640)
  const follow={...fixed,sizeMode:'source'}
  assert.equal(resolveDelivery(follow,2048,1536).height,1536)
  assert.equal(follow.height,480)
  const box=fitDelivery(300,600,resolveDelivery(fixed,300,600))
  assert.equal(box.width/box.height,.5)
  assert.throws(()=>resolveDelivery({...follow,margin:50},100,100),/边距/)
  assert.doesNotThrow(()=>validateDelivery({...follow,width:0,height:0}))
  assert.throws(()=>resolveDelivery({...follow,width:0,height:0},8192,8192),/像素/)
})
test('delivery options round-trip in recipes; old recipes receive compatible defaults',()=>{
  const settings=recipeSettings({delivery:{...defaultDelivery,enabled:true,sizeMode:'source',background:'custom',color:'#aabbcc',apiKey:'NO'}})
  assert.equal(settings.delivery.sizeMode,'source')
  assert.equal(settings.delivery.color,'#aabbcc')
  assert.equal(settings.delivery.apiKey,undefined)
  assert.equal(recipeSettings({delivery:{enabled:true}}).delivery.background,'transparent')
  for(const options of [{background:'bad'},{sizeMode:'bad'},{color:'red'}])assert.throws(()=>validateDelivery({...defaultDelivery,...options}))
})
test('old delivery results select original source without rewriting history',()=>{
  const entry={id:'r',afterUrl:'old-delivery',unformattedUrl:'original'}
  assert.equal(resultSource(entry),'original')
  assert.equal(entry.afterUrl,'old-delivery')
  assert.equal(resultSource({afterUrl:'new-original'}),'new-original')
})
test('subject instructions survive project recovery and only modify their own request',()=>{
  const a={id:'a',x:0,y:0,w:.5,h:.5,instruction:'只保留红色商品'},b={...a,id:'b',instruction:''}
  const recovered=recoverWorkspace(sanitizeWorkspace({subjectRegionMap:{image:{regions:[a,b]}}}))
  assert.equal(recovered.subjectRegionMap.image.regions[0].instruction,a.instruction)
  assert.match(subjectPrompt('保持文字',a),/保持文字[\s\S]*只保留红色商品/)
  assert.equal(subjectPrompt('保持文字',b),'保持文字')
  assert.throws(()=>sanitizeWorkspace({subjectRegionMap:{image:{regions:[{...a,instruction:42}]}}}),/处理说明/)
})
test('new delivery defaults cannot resurrect previously migrated/deleted templates',()=>{
  const delivery={enabled:true,trim:true,width:1024,height:1024,margin:48,occupancy:90}
  const old={id:'legacy',name:'旧模板',settings:{workflow:'cutout',prompt:'保真',size:'1024x1024',quality:'high',background:'transparent',resultCount:1,delivery}}
  const oldKey=JSON.stringify(['p','legacy','旧模板','general',old.settings])
  assert.equal(templateMigrationKey('p',old),oldKey)
  const library={...emptyLibrary(),migrated:[oldKey]}
  assert.equal(migrateProjectTemplates(library,[{id:'p',workspace:{recipes:[old]}}]).templates.length,0)
})
