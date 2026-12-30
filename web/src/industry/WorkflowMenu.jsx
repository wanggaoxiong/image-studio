import React from 'react'
import ToolbarMenu from '../components/workflow/ToolbarMenu.jsx'
import { currentJob, workflows } from '../../shared/industry-workflows.mjs'
import './industry.css'

const paths = {
  grid: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  user: 'M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0z M4 21a8 7 0 0 1 16 0',
  pen: 'm4 16 13-13 4 4-13 13-5 1z M14 6l4 4 M4 16l4 4',
  bag: 'M4 7h16l1 14H3z M8 10V6a4 4 0 0 1 8 0v4',
  dish: 'M3 16h18 M5 16a7 7 0 0 1 14 0 M12 9V6 M10 6h4 M4 19h16',
  house: 'm2 11 10-9 10 9 M5 9v12h14V9 M10 21v-7h4v7',
  go: 'M4 12h16m-6-6 6 6-6 6',
  check: 'm4 12 5 5L20 6',
  down: 'm6 9 6 6 6-6',
  right: 'm9 6 6 6-6 6',
}
export function FlowIcon({ name }) {
  return (
    <svg
      width="17"
      height="17"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  )
}

export function JobLink({ job, open, access }) {
  if (!job) return null
  return (
    <button className="iw-job" onClick={() => open({ id: 'commerce', resume: true })}>
      {job.thumbnail ? (
        <img src={job.thumbnail} alt="" />
      ) : (
        <span className="iw-icon">
          <FlowIcon name="bag" />
        </span>
      )}
      <span className="iw-copy">
        <strong>{job.name}</strong>
        <small>
          {job.archived
            ? '已归档'
            : job.total
              ? `${job.approved} / ${job.total} 定稿 · ${job.pending} 待审`
              : '待导入商品'}
        </small>
      </span>
      <span className="iw-continue">
        {job.archived || access.readOnly ? '查看作业' : job.next && access.reviewer ? '继续审核' : '继续作业'}
        <FlowIcon name="go" />
      </span>
    </button>
  )
}

export default function WorkflowMenu({ disabled, open, getWorkspace, access }) {
  return (
    <ToolbarMenu
      ariaLabel="工作流"
      className="iw-trigger"
      popoverClassName="iw-menu"
      align="center"
      disabled={disabled}
      label="工作流"
    >
      {(close) => {
        // Read the latest project only when this menu opens, not the initial editor snapshot.
        const job = currentJob(getWorkspace()?.commerce)
        const go = (route) => {
          close()
          open(route)
        }
        return (
          <>
            {job && (
              <>
                <span className="popover-heading">上次作业 · 电商套图</span>
                <JobLink job={job} open={go} access={access} />
                <div className="popover-divider" />
              </>
            )}
            <span className="popover-heading">行业工作流</span>
            {workflows
              .filter((w) => w.stage !== 'preview' && w.stage !== 'editor')
              .map((w) => (
                <button key={w.id} aria-label={w.name} onClick={() => go({ id: w.id })}>
                  <span className="iw-icon">
                    <FlowIcon name={w.icon} />
                  </span>
                  <span className="iw-copy">
                    <strong>{w.name}</strong>
                    <small>{access.readOnly ? '只读 · 查看已有成果' : w.output}</small>
                  </span>
                  <FlowIcon name="right" />
                </button>
              ))}
            <div className="popover-divider" />
            <button onClick={() => go({ id: 'catalog' })}>
              <FlowIcon name="grid" />
              <span className="iw-copy">全部工作流</span>
              <FlowIcon name="go" />
            </button>
          </>
        )
      }}
    </ToolbarMenu>
  )
}
