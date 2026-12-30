import React, { lazy, Suspense } from 'react'
import { workflowAccess } from '../../shared/industry-workflows.mjs'

// Keep the editor mounted while navigating, and load only the chosen workbench.
const Board = lazy(() => import('./BoardStudio.jsx'))
const screens = {
  menu: Board,
  property: Board,
  library: lazy(() => import('../library/AssetCenter.jsx')),
  catalog: lazy(() => import('./WorkflowCatalog.jsx')),
  commerce: lazy(() => import('../commerce/CommerceStudio.jsx')),
}

export default function WorkflowHost({ route, open, product, readOnly, context, ...props }) {
  const Screen = screens[route.id]
  if (!Screen) return null
  const access = workflowAccess(product, readOnly, context.access)
  return (
    <Suspense fallback={<span role="status">正在载入工作流…</span>}>
      <Screen
        {...props}
        open={open}
        route={route}
        context={{ ...context, workspaceId: product?.workspaceId }}
        access={access}
        readOnly={readOnly}
        batch={access.batch}
        onClose={() => open(null)}
      />
    </Suspense>
  )
}
