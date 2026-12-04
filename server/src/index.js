import express from 'express'
import cors from 'cors'
import fs from 'node:fs'
import path from 'node:path'
import { PORT, ROOT } from './config.js'
import { initStore } from './store.js'
import routes from './routes.js'

await initStore()

const app = express()
app.disable('x-powered-by')
app.use(cors())
app.use(express.json({ limit: '10mb' }))

app.use('/api', routes)

const webDist = path.join(ROOT, 'web', 'dist')
const webIndex = path.join(webDist, 'index.html')
if (fs.existsSync(webIndex)) {
  app.use(express.static(webDist, { index: false, maxAge: '1h' }))
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/')) return next()
    res.sendFile(webIndex)
  })
}

app.use('/api', (req, res) => {
  res.status(404).json({ error: 'Not found' })
})

app.use((err, req, res, next) => {
  if (res.headersSent) return next(err)
  const status =
    err?.status ||
    (err?.name === 'MulterError' ? (err.code === 'LIMIT_FILE_SIZE' ? 413 : 400) : 500)
  if (status >= 500) console.error(err)
  res.status(status).json({ error: err?.message || 'Server error' })
})

app.listen(PORT, () => {
  console.log(`Riwaya Studio API listening on http://localhost:${PORT}`)
  if (!fs.existsSync(webIndex)) {
    console.log('Web build not found. Run "pnpm dev" for development or "pnpm build" for production.')
  }
})
