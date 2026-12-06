import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { electronExecutable } from '../../scripts/lib/tooling.mjs'

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

export async function loadPlaywright() {
  try {
    const override = process.env.PLAYWRIGHT_MODULE
    return await import(override ? (override.startsWith('file:') ? override : pathToFileURL(path.resolve(override)).href) : 'playwright')
  } catch (error) {
    throw new Error(`Playwright could not be loaded. Run npm run setup:e2e. ${error.message}`)
  }
}

export function electronOptions(userData) {
  if (!path.isAbsolute(userData) || !fs.statSync(userData).isDirectory()) throw new Error('An isolated, existing absolute userData directory is required.')
  const env = { ...process.env, IMAGE_STUDIO_USER_DATA_DIR: userData, IMAGE_NEW_USER_DATA_DIR: userData }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.ELECTRON_START_URL
  const override = process.env.IMAGE_STUDIO_EXECUTABLE || process.env.IMAGE_NEW_EXECUTABLE
  if (!override && !fs.existsSync(path.join(root, 'web/dist/index.html'))) throw new Error('Build the frontend first: npm run build:web')
  if (override && !path.isAbsolute(override)) throw new Error('IMAGE_STUDIO_EXECUTABLE must be an absolute path to the executable, not an .app directory.')
  return { executablePath: override || electronExecutable(root), args: override ? [] : [root], env, timeout: 30000 }
}

export function browserOptions() {
  const executablePath = process.env.PLAYWRIGHT_BROWSER
  if (executablePath && !path.isAbsolute(executablePath)) throw new Error('PLAYWRIGHT_BROWSER must be an absolute executable path.')
  return { headless: true, ...(executablePath ? { executablePath } : { channel: 'chromium' }) }
}
