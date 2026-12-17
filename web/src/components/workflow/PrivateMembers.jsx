import React, { useEffect, useState } from 'react'
import WorkflowModal from './WorkflowModal.jsx'
import { serviceRequest } from './ServiceCenter.jsx'

const roles = { owner:'所有者', admin:'管理员', creator:'创作者', viewer:'只读成员' }
export default function PrivateMembers({ user, onClose }) {
  const [members, setMembers] = useState([])
  const [busy, setBusy] = useState(false)
  const [invite, setInvite] = useState('')
  const [error, setError] = useState('')
  async function refresh() {
    setMembers((await serviceRequest('/api/admin/users')).users)
  }
  useEffect(() => { refresh().catch(e => setError(e.message)) }, [])
  async function update(body, existing = false) {
    setBusy(true); setError(''); setInvite('')
    try {
      const result = await serviceRequest(existing ? '/api/admin/users/update' : '/api/admin/users', body)
      if (!existing) setInvite(result.firstLoginUrl)
      await refresh()
    } catch (e) { setError(e.message) } finally { setBusy(false) }
  }
  return <WorkflowModal label="私有部署成员管理" busy={busy} onClose={onClose}>
    <section className="workflow-dialog service-center">
      <header><h2>私有部署成员管理</h2><button disabled={busy} onClick={onClose} aria-label="关闭">×</button></header>
      <form onSubmit={e => {
        e.preventDefault()
        const fields = new FormData(e.currentTarget)
        update({ username:fields.get('username'), role:fields.get('role'), generateTempPassword:true })
      }}>
        <fieldset disabled={busy}><legend>邀请成员</legend>
          <label>用户名<input required name="username" minLength={3} maxLength={40} autoComplete="off" /></label>
          <label>角色<select name="role"><option value="creator">创作者</option><option value="viewer">只读成员</option>
            {user.role === 'owner' && <option value="admin">管理员</option>}
          </select></label>
          <button>创建账号与首次登录链接</button>
          {invite && <p role="status">仅发送给受邀成员，48 小时内有效：{invite}</p>}
        </fieldset>
      </form>
      {error && <p role="alert">{error}</p>}
      {members.map(m => {
        const freeze = m.status === 'active'
        return <div className="service-actions" key={m.id}>
          <span>{m.username} · {roles[m.role]} · {freeze ? '正常' : '冻结'}</span>
          {m.role !== 'owner' && (user.role === 'owner' || m.role !== 'admin') && <button disabled={busy}
            onClick={() => { if (window.confirm(`确认${freeze ? '冻结' : '恢复'} ${m.username}？`)) update({ userId:m.id, status:freeze ? 'frozen' : 'active' }, true) }}>
            {freeze ? '冻结' : '恢复'}</button>}
        </div>
      })}
    </section>
  </WorkflowModal>
}
