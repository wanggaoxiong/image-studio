import fs from 'node:fs/promises'
import path from 'node:path'
export async function writeSyntheticModel(root) {
  const header = Buffer.from(JSON.stringify({ fixture: { shape: [1], dtype: 'U8', data_offsets: [0,1] } }))
  const prefix = Buffer.alloc(8)
  prefix.writeBigUInt64LE(BigInt(header.length))
  const source = path.join(root, 'fixture.safetensors')
  await fs.writeFile(source, Buffer.concat([prefix, header, Buffer.from([0])]))
  return source
}
