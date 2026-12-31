import { execFileSync, spawn } from 'node:child_process'
import { createServer } from 'vite'
import electron from 'electron'

execFileSync(process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.node.json'], {
  stdio: 'inherit'
})

const server = await createServer({ server: { port: 5174 } })
await server.listen()

const env = { ...process.env, VITE_DEV_SERVER_URL: server.resolvedUrls.local[0] }
delete env.ELECTRON_RUN_AS_NODE
const child = spawn(electron, ['.', ...process.argv.slice(2)], { stdio: 'inherit', env })
child.on('exit', (code) => {
  server.close()
  process.exit(code ?? 0)
})
