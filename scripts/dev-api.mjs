import path from 'node:path'
import { fileURLToPath } from 'node:url'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
process.env.HOST = '127.0.0.1'
process.env.PORT ||= '8798'
process.env.CONFIG_PATH ||= path.join(root, '.local', 'image-studio.config.json')
process.env.ALLOWED_ORIGINS = 'http://127.0.0.1:3100,http://localhost:3100'
await import('../desktop/server.mjs')
