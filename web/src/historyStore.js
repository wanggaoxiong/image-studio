const dbName = 'azure-gpt-image-workbench'
const storeName = 'history'
const recordId = 'entries'
let saveQueue = Promise.resolve()

function getDesktopHistoryBridge() {
  if (typeof window === 'undefined') {
    return null
  }
  const bridge = window.desktopBridge?.history
  if (
    bridge &&
    typeof bridge.load === 'function' &&
    typeof bridge.save === 'function' &&
    typeof bridge.clear === 'function'
  ) {
    return bridge
  }
  return null
}

function openDb() {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !window.indexedDB) {
      resolve(null)
      return
    }

    const request = window.indexedDB.open(dbName, 1)
    request.onerror = () => reject(request.error)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(storeName)) {
        db.createObjectStore(storeName, { keyPath: 'id' })
      }
    }
    request.onsuccess = () => resolve(request.result)
  })
}

export async function loadHistoryEntries() {
  const desktopBridge = getDesktopHistoryBridge()
  if (desktopBridge) {
    return (await desktopBridge.load()) || []
  }
  const db = await openDb()
  if (!db) {
    return []
  }

  return new Promise((resolve, reject) => {
    const transaction = db.transaction(storeName, 'readonly')
    const store = transaction.objectStore(storeName)
    const request = store.get(recordId)
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      resolve(request.result?.entries || [])
    }
  })
}

export async function saveHistoryEntries(entries) {
  const saveTask = saveQueue.catch(() => {}).then(async () => {
    const desktopBridge = getDesktopHistoryBridge()
    if (desktopBridge) {
      await desktopBridge.save(entries)
      return
    }
    const db = await openDb()
    if (!db) {
      return
    }

    await new Promise((resolve, reject) => {
      const transaction = db.transaction(storeName, 'readwrite')
      const store = transaction.objectStore(storeName)
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(transaction.error)
      store.put({
        id: recordId,
        updatedAt: new Date().toISOString(),
        entries,
      })
    })
  })
  saveQueue = saveTask.catch(() => {})
  return saveTask
}

export async function clearHistoryEntries() {
  const clearTask = saveQueue.catch(() => {}).then(async () => {
    const desktopBridge = getDesktopHistoryBridge()
    if (desktopBridge) {
      await desktopBridge.clear()
      return
    }
    const db = await openDb()
    if (!db) {
      return
    }

    await new Promise((resolve, reject) => {
      const transaction = db.transaction(storeName, 'readwrite')
      const store = transaction.objectStore(storeName)
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(transaction.error)
      store.delete(recordId)
    })
  })
  saveQueue = clearTask.catch(() => {})
  return clearTask
}
