import { orderCapacityReached } from '../../shared/commerce-orders.mjs'
import React, { useMemo, useRef, useState } from 'react'
import WorkflowModal from '../components/workflow/WorkflowModal.jsx'
import { StudioDialog } from '../components/StudioDialog.jsx'
import { FlowIcon, JobLink } from './WorkflowMenu.jsx'
import { channels, shots } from '../../shared/commerce.mjs'
import {
  currentJob,
  saveCommercePreset,
  startCommerceOrder,
  workflowOptions,
  workflows,
} from '../../shared/industry-workflows.mjs'
import { artworkLayers, assertDeliverable } from '../artwork.mjs'
import { renderDelivery } from '../imageDelivery.js'
import { resultSource } from '../workflow.mjs'

const industries = workflows.filter((w) => w.stage !== 'editor')

async function importArtwork({ item, layersMap }, category) {
  assertDeliverable(item)
  const { importPhoto } = await import('../commerce/imaging.js')
  const { blob } = await renderDelivery(
    resultSource(item),
    {},
    { format: 'png', overlayLayers: artworkLayers(item, layersMap) },
  )
  const photo = await importPhoto(new File([blob], '创作台成片.png', { type: blob.type }), category)
  return { ...photo, editorResultId: item.id }
}

export default function WorkflowCatalog({
  route,
  open,
  projectName,
  access,
  value,
  onChange,
  onSave,
  onBusy,
  presets = [],
  savePresets,
  artwork,
}) {
  const [flow, chooseFlow] = useState(industries[0])
  const [selected, select] = useState(value?.scheme)
  const [title, rename] = useState(null)
  const [dialog, showDialog] = useState(null)
  const [presetName, setPresetName] = useState('')
  const [error, report] = useState('')
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  const choices = workflowOptions(flow, flow.id === 'commerce' ? presets : [])
  const preset = choices.find((p) => p.id === selected) || choices[0]
  const preview = flow.stage === 'preview',
    board = flow.id !== 'commerce'
  const job = useMemo(() => currentJob(value), [value])
  const full = orderCapacityReached(value)
  const name = title ?? `${preset.name.slice(0, 43)} · ${value ? (value.orders?.length || 0) + 2 : 1}`
  const transfer = route.transfer && !preview
  const close = () => open(route.from ? { id: route.from, position: route.position } : null)
  function pick(id) {
    select(id)
    rename(null)
    report('')
  }
  async function commit(action) {
    if (lock.current || access.readOnly || flow.id !== 'commerce' || preview) return
    lock.current = true
    setBusy(true)
    onBusy(true)
    report('')
    try {
      await action()
    } catch (e) {
      report(e.message || '未能创建作业，请检查素材')
    } finally {
      lock.current = false
      onBusy(false)
      setBusy(false)
    }
  }
  function manage() {
    commit(async () => {
      const next =
        dialog === 'save' ? saveCommercePreset(presets, value, presetName) : presets.filter((p) => p.id !== preset.id)
      await savePresets(next)
      pick(dialog === 'save' ? next.at(-1).id : flow.presets[0].id)
      showDialog(null)
    })
  }
  function start() {
    if (full) return
    commit(async () => {
      const photo = transfer ? await importArtwork(artwork, preset.category) : null
      const order = startCommerceOrder(value, presets, preset.id, name, photo)
      await onSave(order)
      onChange(order)
      open({ id: flow.id })
    })
  }
  return (
    <WorkflowModal label="全部工作流" busy={busy} onClose={close}>
      <section className="workflow-dialog iw-catalog">
        <header>
          <div>
            <h2>全部工作流</h2>
            <p>{[projectName, access.edition, access.label].filter(Boolean).join('　/　')}</p>
          </div>
          <button disabled={busy} onClick={close}>
            {route.from === 'library' ? '返回资产库' : route.from ? '返回电商套图' : '返回创作台'}
          </button>
        </header>
        <fieldset disabled={busy} className="iw-layout">
          <aside>
            {job && (
              <>
                <h3>当前作业</h3>
                <JobLink job={job} open={open} access={access} />
              </>
            )}
            <h3>行业工作流</h3>
            <nav aria-label="行业工作流">
              {industries.map((w) => (
                <button
                  key={w.id}
                  aria-label={w.name}
                  aria-pressed={w.id === flow.id}
                  onClick={() => {
                    chooseFlow(w)
                    pick(w.presets[0].id)
                  }}
                >
                  <span className="iw-icon">
                    <FlowIcon name={w.icon} />
                  </span>
                  <span className="iw-copy">
                    <strong>{w.name}</strong>
                    <small>{w.stage === 'preview' ? '规划中 · 查看方案' : w.description}</small>
                  </span>
                  <FlowIcon name={w === flow ? 'check' : 'right'} />
                </button>
              ))}
            </nav>
          </aside>
          <div className="iw-detail">
            <div className="iw-heading">
              <h2>{flow.name}</h2>
              {board ? (
                <span>实拍排版 · 本地处理</span>
              ) : preview ? (
                <span>规划预览</span>
              ) : (
                <button onClick={() => open({ id: flow.id })}>{value ? '打开现有作业' : '打开工作台'} →</button>
              )}
            </div>
            <div className="iw-steps">
              {flow.steps.map((step, i) => (
                <span key={step}>
                  {i > 0 && <FlowIcon name="right" />}
                  {step}
                </span>
              ))}
            </div>
            <div className="iw-options" aria-label="内置方案">
              {flow.presets.map((p) => (
                <button key={p.id} aria-pressed={preset.id === p.id} onClick={() => pick(p.id)}>
                  {p.name}
                </button>
              ))}
            </div>
            {!board && !preview && (presets.length > 0 || (value && !access.readOnly)) && (
              <div className="iw-options">
                <label>
                  项目方案
                  <select
                    aria-label="项目方案"
                    value={preset.workflow ? preset.id : ''}
                    onChange={(e) => pick(e.target.value)}
                  >
                    <option value="">选择已保存方案 ({presets.length})</option>
                    {choices
                      .filter((p) => p.workflow)
                      .map((p) => (
                        <option value={p.id} key={p.id}>
                          {p.name}
                        </option>
                      ))}
                  </select>
                </label>
                {value && !access.readOnly && (
                  <button
                    onClick={() => {
                      report('')
                      setPresetName(job.name)
                      showDialog('save')
                    }}
                  >
                    保存当前作业方案
                  </button>
                )}
                {preset.workflow && !access.readOnly && (
                  <button
                    onClick={() => {
                      report('')
                      showDialog('remove')
                    }}
                  >
                    删除方案
                  </button>
                )}
              </div>
            )}
            <dl>
              <dt>建议素材</dt>
              <dd>{preset.brief}</dd>
              <dt>拍摄清单</dt>
              <dd>{preset.outputs.join('、')}</dd>
              {preset.style && (
                <>
                  <dt>摄影风格</dt>
                  <dd>{preset.style}</dd>
                </>
              )}
              <dt>审核重点</dt>
              <dd>{preset.check}</dd>
              <dt>交付方式</dt>
              <dd>
                {flow.output}
                {!board && !preview && (
                  <small>
                    {(preset.platforms || value?.platforms || Object.keys(channels))
                      .map((k) => channels[k].name)
                      .join(' · ')}
                  </small>
                )}
              </dd>
            </dl>
            {board ? (
              <div className="iw-new">
                <button className="primary-btn" onClick={() => open({ id: flow.id, preset: preset.id })}>
                  进入{flow.name}工作台
                </button>
                <small>仅使用提供的图片与文字，不调用模型。</small>
              </div>
            ) : preview ? (
              <p>仅展示规划中的方案，暂不支持创建作业。</p>
            ) : access.readOnly ? (
              <p>当前项目只读，可打开工作台查看已有成果。</p>
            ) : full ? (
              <p>项目上限为 10 份进行中、含归档共 100 份。请先归档或切换项目。</p>
            ) : (
              <>
                {transfer && (
                  <div className="iw-transfer">
                    <img alt="创作台参考" src={resultSource(artwork.item)} />
                    <span>
                      将当前成片作为参考图<small>包含可见文字层。请核实实物与视角，生成图不能代替实拍。</small>
                    </span>
                  </div>
                )}
                <div className="iw-new">
                  <label>
                    新任务单名称
                    <input maxLength={48} value={name} onChange={(e) => rename(e.target.value)} />
                  </label>
                  <button className="primary-btn" disabled={!name.trim()} onClick={start}>
                    {busy ? '准备素材…' : transfer ? '带入成片并新建' : '按方案新建作业'}
                  </button>
                </div>
                <p>在本项目中新建独立任务单，不覆盖已有作业，不调用模型。</p>
              </>
            )}
            {error && !dialog && <p role="alert">{error}</p>}
          </div>
        </fieldset>
        {dialog && (
          <StudioDialog
            busy={busy}
            title={dialog === 'save' ? '保存当前作业方案' : '删除项目方案'}
            close={() => {
              showDialog(null)
              report('')
            }}
            footer={
              <>
                <button
                  disabled={busy}
                  onClick={() => {
                    showDialog(null)
                    report('')
                  }}
                >
                  取消
                </button>
                <button disabled={busy} className="sd-primary" onClick={manage}>
                  {dialog === 'save' ? '保存方案' : '确认删除'}
                </button>
              </>
            }
          >
            {dialog === 'save' ? (
              <>
                <p>保存「{job.name}」的整单图位、风格和渠道，不含商品、独立分镜或审核成果。</p>
                <p>{value.kinds.map((k) => shots[k].name).join('、')}</p>
                <label className="iw-save">
                  方案名称
                  <input
                    disabled={busy}
                    maxLength={48}
                    value={presetName}
                    onChange={(e) => setPresetName(e.target.value)}
                  />
                </label>
              </>
            ) : (
              <p>从项目中删除「{preset.name}」？已创建的作业不受影响。</p>
            )}
            {error && (
              <p className="sd-danger" role="alert">
                {error}
              </p>
            )}
          </StudioDialog>
        )}
      </section>
    </WorkflowModal>
  )
}
