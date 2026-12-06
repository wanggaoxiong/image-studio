import test from 'node:test'
import assert from 'node:assert/strict'
import { copyTextSafely } from '../web/src/clipboard.mjs'

function fakeDocument(execResult) {
  let appended = false
  let removed = false
  return {
    body: {
      appendChild() { appended = true },
    },
    createElement() {
      return {
        value: '',
        style: {},
        setAttribute() {},
        focus() {},
        select() {},
        setSelectionRange() {},
        remove() { removed = true },
      }
    },
    execCommand(command) {
      assert.equal(command, 'copy')
      assert.equal(appended, true)
      if (execResult instanceof Error) throw execResult
      return execResult
    },
    wasRemoved: () => removed,
  }
}

test('copyTextSafely uses Clipboard API in secure context when available', async () => {
  let written = ''
  const result = await copyTextSafely('bash scripts/build-mac.sh --arch arm64', {
    isSecureContext: true,
    navigator: { clipboard: { async writeText(value) { written = value } } },
  })
  assert.equal(result.ok, true)
  assert.equal(result.method, 'clipboard-api')
  assert.equal(written, 'bash scripts/build-mac.sh --arch arm64')
})

test('copyTextSafely falls back to execCommand when Clipboard API fails or context is non-secure', async () => {
  const doc = fakeDocument(true)
  const result = await copyTextSafely('cmd', {
    isSecureContext: false,
    navigator: { clipboard: { async writeText() { throw new Error('blocked') } } },
    document: doc,
  })
  assert.equal(result.ok, true)
  assert.equal(result.method, 'execCommand')
  assert.equal(doc.wasRemoved(), true)
})

test('copyTextSafely never reports fake success when copy fails', async () => {
  const docFalse = fakeDocument(false)
  const failed = await copyTextSafely('cmd', {
    isSecureContext: true,
    navigator: { clipboard: { async writeText() { throw new Error('denied') } } },
    document: docFalse,
  })
  assert.equal(failed.ok, false)
  assert.equal(docFalse.wasRemoved(), true)

  const docThrow = fakeDocument(new Error('not supported'))
  const threw = await copyTextSafely('cmd', { isSecureContext: false, navigator: {}, document: docThrow })
  assert.equal(threw.ok, false)
  assert.equal(docThrow.wasRemoved(), true)

  const unavailable = await copyTextSafely('cmd', { isSecureContext: false, navigator: {}, document: null })
  assert.equal(unavailable.ok, false)
})
