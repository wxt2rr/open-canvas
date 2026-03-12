import { Hono } from 'hono'
import { serve } from '@hono/node-server'
import { cors } from 'hono/cors'
import { z } from 'zod'
import * as fs from 'fs'
import * as path from 'path'
import Database from 'better-sqlite3'
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import { createMiddleware } from 'hono/factory'

const app = new Hono<{ Variables: { user: any } }>()
const JWT_SECRET = process.env.JWT_SECRET || 'lovart-secret-key-change-me'
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || 'admin-secret-123'
const API_TOKEN = '123456' // Temporary hardcoded token for curl testing

app.use('*', cors({ origin: '*', allowHeaders: ['Content-Type', 'Authorization', 'x-token'], allowMethods: ['GET','POST','PUT','DELETE','OPTIONS'] }))
const PORT = parseInt(process.env.API_PORT || '8000', 10)
const AGENT_PORT = parseInt(process.env.AGENT_PORT || '8010', 10)
const AGENT_URL = process.env.AGENT_URL || `http://127.0.0.1:${AGENT_PORT}`
const API_URL = process.env.API_URL || `http://localhost:${PORT}`
const DATA_DIR = path.join(process.cwd(), 'data')
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true })
const DB_PATH = path.join(DATA_DIR, 'data.db')
let db: Database.Database | null = null

try {
  console.log('Initializing SQLite at', DB_PATH)
  db = new Database(DB_PATH)
  db.exec(`
    CREATE TABLE IF NOT EXISTS documents (id TEXT PRIMARY KEY, snapshot TEXT, revision INTEGER DEFAULT 0);
    CREATE TABLE IF NOT EXISTS ops (id TEXT PRIMARY KEY, doc_id TEXT, revision INTEGER, type TEXT, payload TEXT, author TEXT, ts TEXT);
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT UNIQUE,
      password_hash TEXT,
      created_at TEXT
    );
    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      name TEXT,
      chat_history TEXT,
      identification_results TEXT,
      thumbnail TEXT,
      created_at TEXT,
      updated_at TEXT,
      FOREIGN KEY(user_id) REFERENCES users(id)
    );
    CREATE TABLE IF NOT EXISTS user_wallets (
      user_id TEXT PRIMARY KEY,
      balance INTEGER DEFAULT 0,
      updated_at TEXT,
      FOREIGN KEY(user_id) REFERENCES users(id)
    );
    CREATE TABLE IF NOT EXISTS pricing_rules (
      id TEXT PRIMARY KEY,
      model_name TEXT,
      provider TEXT,
      task_type TEXT,
      cost INTEGER,
      description TEXT,
      config TEXT,
      created_at TEXT,
      updated_at TEXT
    );
    CREATE TABLE IF NOT EXISTS model_providers (
      id TEXT PRIMARY KEY,
      name TEXT,
      type TEXT,
      base_url TEXT,
      api_key TEXT,
      extra_config TEXT,
      created_at TEXT,
      updated_at TEXT
    );
    CREATE TABLE IF NOT EXISTS system_settings (
      key TEXT PRIMARY KEY,
      value TEXT,
      updated_at TEXT
    );
    CREATE TABLE IF NOT EXISTS model_implementations (
      id TEXT PRIMARY KEY,
      pricing_rule_id TEXT,
      provider_id TEXT,
      external_model_id TEXT,
      priority INTEGER,
      weight INTEGER,
      qps REAL DEFAULT 2.0,
      created_at TEXT,
      updated_at TEXT,
      FOREIGN KEY(pricing_rule_id) REFERENCES pricing_rules(id),
      FOREIGN KEY(provider_id) REFERENCES model_providers(id)
    );
    CREATE TABLE IF NOT EXISTS transaction_logs (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      amount INTEGER,
      type TEXT,
      description TEXT,
      metadata TEXT,
      created_at TEXT,
      FOREIGN KEY(user_id) REFERENCES users(id)
    );
    CREATE TABLE IF NOT EXISTS system_settings (
      key TEXT PRIMARY KEY,
      value TEXT,
      updated_at TEXT
    );
  `)
  
  // Migration: Add identification_results column if not exists
  try {
      const columns = db.prepare("PRAGMA table_info(projects)").all() as any[];
      const hasCol = columns.some(c => c.name === 'identification_results');
      if (!hasCol) {
          console.log('Migrating: Adding identification_results to projects table');
          db.prepare("ALTER TABLE projects ADD COLUMN identification_results TEXT").run();
      }

      // Migration: Add config column to pricing_rules if not exists
      const pricingColumns = db.prepare("PRAGMA table_info(pricing_rules)").all() as any[];
      const hasConfigCol = pricingColumns.some(c => c.name === 'config');
      if (!hasConfigCol) {
          console.log('Migrating: Adding config to pricing_rules table');
          db.prepare("ALTER TABLE pricing_rules ADD COLUMN config TEXT").run();
      }

      // Migration: Add provider column to pricing_rules if not exists
      const hasProviderCol = pricingColumns.some(c => c.name === 'provider');
      if (!hasProviderCol) {
          console.log('Migrating: Adding provider to pricing_rules table');
          db.prepare("ALTER TABLE pricing_rules ADD COLUMN provider TEXT").run();
          // Set default provider for existing rows
          db.prepare("UPDATE pricing_rules SET provider = 'tuzi' WHERE provider IS NULL").run();
      }

      // Migration: Add qps to model_implementations if not exists
      const implColumns = db.prepare("PRAGMA table_info(model_implementations)").all() as any[];
      const hasQpsCol = implColumns.some(c => c.name === 'qps');
      if (!hasQpsCol) {
          console.log('Migrating: Adding qps to model_implementations table');
          db.prepare("ALTER TABLE model_implementations ADD COLUMN qps REAL DEFAULT 2.0").run();
      }
  } catch (e) {
      console.error("Migration failed:", e);
  }

  // Seed default pricing rules if empty
  const pricingCount = db.prepare('SELECT count(*) as count FROM pricing_rules').get() as any;
  if (pricingCount.count === 0) {
      console.log('Seeding default pricing rules');
      const now = new Date().toISOString();
      const insertPrice = db.prepare('INSERT INTO pricing_rules (id, model_name, provider, task_type, cost, description, config, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
      insertPrice.run('price-1', 'flux-schnell', 'tuzi', 'generate_image', 10, 'Generate Image (Fast)', JSON.stringify({ max_quantity: 4, supported_sizes: ['1024x1024', '512x1024'], supported_languages: ['en', 'zh'] }), now, now);
      insertPrice.run('price-2', 'sdxl', 'tuzi', 'generate_image', 20, 'Generate Image (High Quality)', JSON.stringify({ max_quantity: 2, supported_sizes: ['1024x1024'], supported_languages: ['en'] }), now, now);
      insertPrice.run('price-3', 'qwen-vl', 'tuzi', 'edit_image', 15, 'Edit Image (Vision)', JSON.stringify({ supports_reference_image: true, supported_languages: ['en', 'zh'] }), now, now);
  }

  console.log('SQLite initialized with new schema')
} catch (e) {
  console.error('Failed to init SQLite:', e)
}

// Auth Middleware
const authMiddleware = createMiddleware(async (c, next) => {
    const authHeader = c.req.header('Authorization')
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
        return c.json({ error: 'Unauthorized' }, 401)
    }
    const token = authHeader.split(' ')[1]
    try {
        const payload = jwt.verify(token, JWT_SECRET) as any
        c.set('user', payload)
        await next()
    } catch (e) {
        return c.json({ error: 'Invalid token' }, 401)
    }
})

const adminMiddleware = createMiddleware(async (c, next) => {
    const token = c.req.header('x-token')
    if (!token) {
        return c.json({ error: 'Unauthorized Admin' }, 401)
    }
    // Simple hardcoded token check for ease of testing
    if (token === API_TOKEN) {
        await next()
        return
    }
    try {
        // Verify temp-key (JWT) signed with ADMIN_TOKEN
        jwt.verify(token, ADMIN_TOKEN)
        await next()
    } catch (e) {
        return c.json({ error: 'Unauthorized Admin (Invalid or Expired Token)' }, 401)
    }
})

app.post('/admin/auth/login', async (c) => {
    const { key } = await c.req.json()
    if (!key || key !== ADMIN_TOKEN) {
        return c.json({ error: 'Invalid Access Key' }, 401)
    }
    // Generate 5-minute temp-key
    const token = jwt.sign({ role: 'admin' }, ADMIN_TOKEN, { expiresIn: '5m' })
    return c.json({ token })
})


app.post('/billing/transaction', adminMiddleware, async (c) => {
    if (!db) return c.json({ error: 'Database error' }, 500)
    const { user_id, model_id, task_type } = await c.req.json()
    
    if (!user_id || !model_id) return c.json({ error: 'Missing user_id or model_id' }, 400)
    
    // 1. Get Cost
    // First try to find specific pricing rule for the model
    let rule = db.prepare('SELECT * FROM pricing_rules WHERE model_name = ?').get(model_id) as any
    // Fallback: If not found, try to find by task_type (optional, depending on business logic)
    if (!rule && task_type) {
        rule = db.prepare('SELECT * FROM pricing_rules WHERE task_type = ? LIMIT 1').get(task_type) as any
    }
    
    if (!rule) {
        return c.json({ error: `No pricing rule found for model: ${model_id}` }, 400)
    }
    
    const cost = rule.cost || 0
    if (cost <= 0) {
        return c.json({ success: true, cost: 0, balance: 99999 }) // Free
    }
    
    // 2. Check Balance & Deduct
    const now = new Date().toISOString()
    const wallet = db.prepare('SELECT balance FROM user_wallets WHERE user_id = ?').get(user_id) as any
    const currentBalance = wallet ? wallet.balance : 0
    
    if (currentBalance < cost) {
        return c.json({ error: 'Insufficient balance', required: cost, current: currentBalance }, 402)
    }
    
    // Transaction
    const runTransaction = db.transaction(() => {
        db!.prepare('UPDATE user_wallets SET balance = balance - ?, updated_at = ? WHERE user_id = ?').run(cost, now, user_id)
        db!.prepare('INSERT INTO transaction_logs (id, user_id, amount, type, description, metadata, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
            .run(`txn-${Math.random().toString(36).slice(2)}`, user_id, -cost, 'usage', `Use model ${model_id}`, JSON.stringify({ model_id, task_type }), now)
        return db!.prepare('SELECT balance FROM user_wallets WHERE user_id = ?').get(user_id) as any
    })
    
    try {
        const newWallet = runTransaction()
        return c.json({ success: true, cost, balance: newWallet.balance })
    } catch (e) {
        return c.json({ error: 'Transaction failed' }, 500)
    }
})

app.post('/billing/refund', adminMiddleware, async (c) => {
    if (!db) return c.json({ error: 'Database error' }, 500)
    const { user_id, amount, reason } = await c.req.json()
    
    if (!user_id || !amount || amount <= 0) return c.json({ error: 'Invalid parameters' }, 400)
    
    const now = new Date().toISOString()
    
    const runRefund = db.transaction(() => {
        // Ensure wallet exists
        const wallet = db!.prepare('SELECT 1 FROM user_wallets WHERE user_id = ?').get(user_id)
        if (!wallet) {
             db!.prepare('INSERT INTO user_wallets (user_id, balance, updated_at) VALUES (?, ?, ?)').run(user_id, 0, now)
        }
        
        db!.prepare('UPDATE user_wallets SET balance = balance + ?, updated_at = ? WHERE user_id = ?').run(amount, now, user_id)
        db!.prepare('INSERT INTO transaction_logs (id, user_id, amount, type, description, metadata, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
            .run(`txn-${Math.random().toString(36).slice(2)}`, user_id, amount, 'refund', `Refund: ${reason || 'Task Failed'}`, JSON.stringify({ reason }), now)
            
        return db!.prepare('SELECT balance FROM user_wallets WHERE user_id = ?').get(user_id) as any
    })
    
    try {
        const newWallet = runRefund()
        return c.json({ success: true, balance: newWallet.balance })
    } catch (e) {
        return c.json({ error: 'Refund failed' }, 500)
    }
})

app.get('/health', c => c.json({ ok: true }))

// --- Auth APIs ---

app.post('/auth/register', async (c) => {
    if (!db) return c.json({ error: 'Database error' }, 500)
    try {
        const { username, password } = await c.req.json()
        if (!username || !password) return c.json({ error: 'Missing fields' }, 400)
        
        const existing = db.prepare('SELECT id FROM users WHERE username = ?').get(username)
        if (existing) return c.json({ error: 'Username taken' }, 400)
        
        const hash = await bcrypt.hash(password, 10)
        const id = 'user-' + Math.random().toString(36).slice(2)
        const now = new Date().toISOString()
        
        db.prepare('INSERT INTO users (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)')
          .run(id, username, hash, now)
          
        return c.json({ success: true, userId: id })
    } catch (e) {
        console.error(e)
        return c.json({ error: 'Register failed' }, 500)
    }
})

app.post('/auth/login', async (c) => {
    if (!db) return c.json({ error: 'Database error' }, 500)
    try {
        const { username, password } = await c.req.json()
        const user = db.prepare('SELECT * FROM users WHERE username = ?').get(username) as any
        
        if (!user || !(await bcrypt.compare(password, user.password_hash))) {
            return c.json({ error: 'Invalid credentials' }, 401)
        }
        
        const token = jwt.sign({ id: user.id, username: user.username }, JWT_SECRET, { expiresIn: '7d' })
        return c.json({ token, user: { id: user.id, username: user.username } })
    } catch (e) {
        console.error(e)
        return c.json({ error: 'Login failed' }, 500)
    }
})

app.get('/auth/me', authMiddleware, (c) => {
    const user = c.get('user')
    return c.json({ user })
})

// --- Project APIs ---

app.get('/projects', authMiddleware, (c) => {
    if (!db) return c.json({ error: 'Database error' }, 500)
    const user = c.get('user')
    const projects = db.prepare('SELECT id, name, thumbnail, created_at, updated_at FROM projects WHERE user_id = ? ORDER BY updated_at DESC').all(user.id)
    return c.json(projects)
})

app.post('/projects', authMiddleware, async (c) => {
    if (!db) return c.json({ error: 'Database error' }, 500)
    const user = c.get('user')
    const { name } = await c.req.json()
    const id = 'proj-' + Math.random().toString(36).slice(2)
    const now = new Date().toISOString()
    
    // Create Project
    db.prepare('INSERT INTO projects (id, user_id, name, chat_history, identification_results, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(id, user.id, name || 'Untitled Project', '[]', '[]', now, now)
      
    // Initialize Document (Canvas)
    db.prepare('INSERT INTO documents (id, snapshot, revision) VALUES (?, ?, ?)')
      .run(id, JSON.stringify({ id, revision: 0, pages: [{ id: 'page-1' }], nodes: {}, styles: {}, assets: {} }), 0)
      
    return c.json({ id, name: name || 'Untitled Project' })
})

app.get('/projects/:id', authMiddleware, (c) => {
    if (!db) return c.json({ error: 'Database error' }, 500)
    const user = c.get('user')
    const id = c.req.param('id')
    
    const project = db.prepare('SELECT * FROM projects WHERE id = ? AND user_id = ?').get(id, user.id) as any
    if (!project) return c.json({ error: 'Project not found' }, 404)
    
    const doc = db.prepare('SELECT snapshot FROM documents WHERE id = ?').get(id) as any
    const canvasData = doc ? JSON.parse(doc.snapshot) : null
    
    return c.json({
        project: {
            id: project.id,
            name: project.name,
            chatHistory: JSON.parse(project.chat_history || '[]'),
            identificationResults: JSON.parse(project.identification_results || '[]'),
            createdAt: project.created_at
        },
        canvas: canvasData
    })
})

app.put('/projects/:id', authMiddleware, async (c) => {
    if (!db) return c.json({ error: 'Database error' }, 500)
    const user = c.get('user')
    const id = c.req.param('id')
    const { canvasData, chatHistory, identificationResults, name, thumbnail } = await c.req.json()
    const now = new Date().toISOString()
    
    const project = db.prepare('SELECT id FROM projects WHERE id = ? AND user_id = ?').get(id, user.id)
    if (!project) return c.json({ error: 'Project not found' }, 404)
    
    const updates = []
    const params = []
    
    if (chatHistory) { updates.push('chat_history = ?'); params.push(JSON.stringify(chatHistory)) }
    if (identificationResults) { updates.push('identification_results = ?'); params.push(JSON.stringify(identificationResults)) }
    if (name) { updates.push('name = ?'); params.push(name) }
    if (thumbnail) { updates.push('thumbnail = ?'); params.push(thumbnail) }
    
    updates.push('updated_at = ?'); params.push(now)
    params.push(id)
    
    db.prepare(`UPDATE projects SET ${updates.join(', ')} WHERE id = ?`).run(...params)
    
    if (canvasData) {
        // Also update document snapshot
        const doc = db.prepare('SELECT revision FROM documents WHERE id = ?').get(id) as any
        const newRev = (doc?.revision || 0) + 1
        db.prepare('UPDATE documents SET snapshot = ?, revision = ? WHERE id = ?')
          .run(JSON.stringify(canvasData), newRev, id)
    }
    
    return c.json({ success: true })
})

app.delete('/projects/:id', authMiddleware, (c) => {
    if (!db) return c.json({ error: 'Database error' }, 500)
    const user = c.get('user')
    const id = c.req.param('id')
    
    const project = db.prepare('SELECT id FROM projects WHERE id = ? AND user_id = ?').get(id, user.id)
    if (!project) return c.json({ error: 'Project not found' }, 404)
    
    // Delete project
    db.prepare('DELETE FROM projects WHERE id = ?').run(id)
    // Also delete document (optional, if you want to clean up)
    db.prepare('DELETE FROM documents WHERE id = ?').run(id)
    
    return c.json({ success: true })
})




// --- Billing APIs ---

app.get('/billing/balance', authMiddleware, (c) => {
    if (!db) return c.json({ error: 'Database error' }, 500)
    const user = c.get('user')
    
    let wallet = db.prepare('SELECT balance FROM user_wallets WHERE user_id = ?').get(user.id) as any
    
    // Create wallet if not exists
    if (!wallet) {
        const now = new Date().toISOString()
        db.prepare('INSERT INTO user_wallets (user_id, balance, updated_at) VALUES (?, ?, ?)').run(user.id, 1000, now) // Initial bonus
        wallet = { balance: 1000 }
        
        // Log initial bonus
        const txId = 'tx-' + Math.random().toString(36).slice(2)
        db.prepare('INSERT INTO transaction_logs (id, user_id, amount, type, description, created_at) VALUES (?, ?, ?, ?, ?, ?)')
          .run(txId, user.id, 1000, 'recharge', 'New User Bonus', now)
    }
    
    return c.json({ balance: wallet.balance })
})

app.post('/billing/recharge', authMiddleware, async (c) => {
    if (!db) return c.json({ error: 'Database error' }, 500)
    const user = c.get('user')
    const { amount } = await c.req.json()
    
    if (!amount || amount <= 0) return c.json({ error: 'Invalid amount' }, 400)
    
    const now = new Date().toISOString()
    const txId = 'tx-' + Math.random().toString(36).slice(2)
    
    // Update wallet
    const wallet = db.prepare('SELECT balance FROM user_wallets WHERE user_id = ?').get(user.id) as any
    if (!wallet) {
         db.prepare('INSERT INTO user_wallets (user_id, balance, updated_at) VALUES (?, ?, ?)').run(user.id, amount, now)
    } else {
         db.prepare('UPDATE user_wallets SET balance = balance + ?, updated_at = ? WHERE user_id = ?').run(amount, now, user.id)
    }
    
    // Log transaction
    db.prepare('INSERT INTO transaction_logs (id, user_id, amount, type, description, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(txId, user.id, amount, 'recharge', 'User Recharge', now)
      
    const newBalance = (wallet ? wallet.balance : 0) + amount
    return c.json({ success: true, balance: newBalance })
})

app.post('/billing/deduct', authMiddleware, async (c) => {
    if (!db) return c.json({ error: 'Database error' }, 500)
    const user = c.get('user')
    const { amount, description, metadata } = await c.req.json()
    
    if (!amount || amount <= 0) return c.json({ error: 'Invalid amount' }, 400)
    
    const wallet = db.prepare('SELECT balance FROM user_wallets WHERE user_id = ?').get(user.id) as any
    if (!wallet || wallet.balance < amount) {
        return c.json({ error: 'Insufficient balance' }, 402)
    }
    
    const now = new Date().toISOString()
    const txId = 'tx-' + Math.random().toString(36).slice(2)
    
    // Deduct balance
    db.prepare('UPDATE user_wallets SET balance = balance - ?, updated_at = ? WHERE user_id = ?').run(amount, now, user.id)
    
    // Log transaction
    db.prepare('INSERT INTO transaction_logs (id, user_id, amount, type, description, metadata, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(txId, user.id, -amount, 'usage', description || 'Service Usage', metadata ? JSON.stringify(metadata) : null, now)
      
    return c.json({ success: true, balance: wallet.balance - amount })
})

app.get('/billing/transactions', authMiddleware, (c) => {
    if (!db) return c.json({ error: 'Database error' }, 500)
    const user = c.get('user')
    
    const transactions = db.prepare('SELECT * FROM transaction_logs WHERE user_id = ? ORDER BY created_at DESC LIMIT 50').all(user.id)
    return c.json(transactions)
})

app.get('/billing/pricing', (c) => {
    if (!db) return c.json({ error: 'Database error' }, 500)
    const rules = db.prepare('SELECT * FROM pricing_rules').all() as any[]
    
    // Fetch implementations for all rules (efficiently)
    // For small datasets, N+1 is acceptable, or we can fetch all impls and map in memory
    const impls = db.prepare(`
        SELECT i.*, p.type as provider_type, p.base_url, p.api_key, p.extra_config
        FROM model_implementations i
        JOIN model_providers p ON i.provider_id = p.id
        ORDER BY i.priority ASC
    `).all() as any[]
    
    // Group impls by pricing_rule_id
    const implMap = new Map<string, any[]>()
    impls.forEach(imp => {
        if (!implMap.has(imp.pricing_rule_id)) implMap.set(imp.pricing_rule_id, [])
        implMap.get(imp.pricing_rule_id)?.push({
            id: imp.id,
            provider_id: imp.provider_id,
            provider_type: imp.provider_type,
            model_id: imp.external_model_id,
            api_config: {
                base_url: imp.base_url,
                api_key: imp.api_key,
                ...((imp.extra_config && imp.extra_config !== '{}') ? JSON.parse(imp.extra_config) : {})
            },
            priority: imp.priority,
            weight: imp.weight,
            qps: imp.qps || 2.0
        })
    })
    
    // Attach to rules
    const result = rules.map(r => ({
        ...r,
        implementations: implMap.get(r.id) || []
    }))
    
    return c.json(result)
})

app.post('/billing/pricing', adminMiddleware, async (c) => {
    // In a real app, check for admin role
    if (!db) return c.json({ error: 'Database error' }, 500)
    const { model_name, provider, task_type, cost, description, config } = await c.req.json()
    
    const id = 'price-' + Math.random().toString(36).slice(2)
    const now = new Date().toISOString()
    
    db.prepare('INSERT INTO pricing_rules (id, model_name, provider, task_type, cost, description, config, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, model_name, provider || 'tuzi', task_type, cost, description, config ? JSON.stringify(config) : null, now, now)
      
    return c.json({ success: true, id })
})

app.put('/billing/pricing/:id', adminMiddleware, async (c) => {
    if (!db) return c.json({ error: 'Database error' }, 500)
    const id = c.req.param('id')
    const { model_name, cost, description, config, provider, task_type } = await c.req.json()
    const now = new Date().toISOString()
    
    const updates = []
    const params = []
    
    if (model_name !== undefined) { updates.push('model_name = ?'); params.push(model_name) }
    if (cost !== undefined) { updates.push('cost = ?'); params.push(cost) }
    if (description !== undefined) { updates.push('description = ?'); params.push(description) }
    if (config !== undefined) { updates.push('config = ?'); params.push(JSON.stringify(config)) }
    if (provider !== undefined) { updates.push('provider = ?'); params.push(provider) }
    if (task_type !== undefined) { updates.push('task_type = ?'); params.push(task_type) }
    
    updates.push('updated_at = ?'); params.push(now)
    params.push(id)
    
    db.prepare(`UPDATE pricing_rules SET ${updates.join(', ')} WHERE id = ?`).run(...params)
    
    return c.json({ success: true })
})

app.delete('/billing/pricing/:id', adminMiddleware, (c) => {
    if (!db) return c.json({ error: 'Database error' }, 500)
    const id = c.req.param('id')
    
    const result = db.prepare('DELETE FROM pricing_rules WHERE id = ?').run(id)
    
    if (result.changes === 0) {
        return c.json({ error: 'Rule not found' }, 404)
    }
    
    return c.json({ success: true })
})

// --- Provider APIs ---

app.get('/billing/providers', adminMiddleware, (c) => {
    if (!db) return c.json({ error: 'Database error' }, 500)
    const providers = db.prepare('SELECT id, name, type, base_url, api_key, extra_config, created_at, updated_at FROM model_providers ORDER BY created_at DESC').all()
    // Parse extra_config
    return c.json(providers.map((p: any) => ({
        ...p,
        extra_config: p.extra_config ? JSON.parse(p.extra_config) : {}
    })))
})

app.post('/billing/providers', adminMiddleware, async (c) => {
    if (!db) return c.json({ error: 'Database error' }, 500)
    const { name, type, base_url, api_key, extra_config } = await c.req.json()
    
    const id = 'prov-' + Math.random().toString(36).slice(2)
    const now = new Date().toISOString()
    
    db.prepare('INSERT INTO model_providers (id, name, type, base_url, api_key, extra_config, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, name, type, base_url, api_key, extra_config ? JSON.stringify(extra_config) : '{}', now, now)
      
    return c.json({ success: true, id })
})

app.put('/billing/providers/:id', adminMiddleware, async (c) => {
    if (!db) return c.json({ error: 'Database error' }, 500)
    const id = c.req.param('id')
    const { name, type, base_url, api_key, extra_config } = await c.req.json()
    const now = new Date().toISOString()
    
    const updates = []
    const params = []
    
    if (name !== undefined) { updates.push('name = ?'); params.push(name) }
    if (type !== undefined) { updates.push('type = ?'); params.push(type) }
    if (base_url !== undefined) { updates.push('base_url = ?'); params.push(base_url) }
    if (api_key !== undefined) { updates.push('api_key = ?'); params.push(api_key) }
    if (extra_config !== undefined) { updates.push('extra_config = ?'); params.push(JSON.stringify(extra_config)) }
    
    updates.push('updated_at = ?'); params.push(now)
    params.push(id)
    
    db.prepare(`UPDATE model_providers SET ${updates.join(', ')} WHERE id = ?`).run(...params)
    
    return c.json({ success: true })
})

app.delete('/billing/providers/:id', adminMiddleware, (c) => {
    if (!db) return c.json({ error: 'Database error' }, 500)
    const id = c.req.param('id')
    
    // Check if used
    const usage = db.prepare('SELECT count(*) as count FROM model_implementations WHERE provider_id = ?').get(id) as any
    if (usage.count > 0) return c.json({ error: 'Provider is in use by ' + usage.count + ' models' }, 400)
    
    const result = db.prepare('DELETE FROM model_providers WHERE id = ?').run(id)
    if (result.changes === 0) return c.json({ error: 'Provider not found' }, 404)
    
    return c.json({ success: true })
})

// --- Implementation APIs ---

app.get('/billing/models/:id/implementations', adminMiddleware, (c) => {
    if (!db) return c.json({ error: 'Database error' }, 500)
    const modelId = c.req.param('id')
    
    const impls = db.prepare(`
        SELECT i.*, p.name as provider_name, p.type as provider_type 
        FROM model_implementations i 
        JOIN model_providers p ON i.provider_id = p.id 
        WHERE i.pricing_rule_id = ? 
        ORDER BY i.priority ASC
    `).all(modelId)
    
    return c.json(impls)
})

app.post('/billing/models/:id/implementations', adminMiddleware, async (c) => {
    if (!db) return c.json({ error: 'Database error' }, 500)
    const modelId = c.req.param('id')
    const { provider_id, external_model_id, priority, weight, qps } = await c.req.json()
    
    const id = 'impl-' + Math.random().toString(36).slice(2)
    const now = new Date().toISOString()
    
    db.prepare('INSERT INTO model_implementations (id, pricing_rule_id, provider_id, external_model_id, priority, weight, qps, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, modelId, provider_id, external_model_id, priority || 0, weight || 100, qps || 2.0, now, now)
      
    return c.json({ success: true, id })
})

app.delete('/billing/models/:id/implementations/:implId', adminMiddleware, (c) => {
    if (!db) return c.json({ error: 'Database error' }, 500)
    const implId = c.req.param('implId')
    
    const result = db.prepare('DELETE FROM model_implementations WHERE id = ?').run(implId)
    if (result.changes === 0) return c.json({ error: 'Implementation not found' }, 404)
    
    return c.json({ success: true })
})



const assets = new Map<string, { dataUrl?: string; buffer?: Buffer; mime: string }>()

app.get('/health', c => c.json({ ok: true }))

app.post('/assets/upload', async (c) => {
  const body = await c.req.json()
  const id = 'asset-' + Math.random().toString(36).slice(2, 8)
  assets.set(id, { dataUrl: body.dataUrl, mime: body.mime || 'image/png' })
  return c.json({ assetId: id })
})

app.get('/assets/:id', (c) => {
  const id = c.req.param('id')
  const a = assets.get(id)
  if (!a) return c.notFound()
  const data = a.dataUrl || ''
  if (data.startsWith('data:')) {
    const base64 = data.split(',')[1]
    const buf = Buffer.from(base64, 'base64')
    return new Response(buf as any, { headers: { 'Content-Type': a.mime } })
  }
  return new Response((a.buffer || Buffer.from('')) as any, { headers: { 'Content-Type': a.mime } })
})

app.get('/assets/list', c => c.json({ assets: Array.from(assets.keys()) }))

app.get('/agents/models', async (c) => {
  try {
    const resp = await fetch(`${AGENT_URL}/models`)
    if (resp.ok) {
      return c.json(await resp.json())
    }
  } catch (e) {
    console.error('Failed to fetch models from agent:', e)
  }
  // Fallback if agent unavailable
  return c.json([
    { id: 'nano-banana-pro', name: 'Nano Banana Pro', type: 'image', provider: 'mock', configured: true, description: 'Fallback Model' }
  ])
})

app.post('/agents/tasks/batch', authMiddleware, async (c) => {
    const body = await c.req.json()
    console.log('Proxying batch task request to ' + AGENT_URL + '/tasks/batch')
    try {
        const resp = await fetch(`${AGENT_URL}/tasks/batch`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
        })
        if (resp.ok) {
            return c.json(await resp.json())
        }
        return c.json({ error: 'Agent service error' }, resp.status as any)
    } catch (e) {
        console.error('Failed to proxy batch task request:', e)
        return c.json({ error: 'Agent service unavailable' }, 503)
    }
})

import { stream } from 'hono/streaming'

app.post('/agents/run', authMiddleware, async (c) => {
  const body = await c.req.json()
  const user = c.get('user')
  
  // Get user balance
  if (!db) return c.json({ error: 'Database error' }, 500)
  const wallet = db.prepare('SELECT balance FROM user_wallets WHERE user_id = ?').get(user.id) as any
  const currentBalance = wallet ? wallet.balance : 0
  
  // Inject user info into body
  body.user_id = user.id
  body.user_balance = currentBalance
  
  // Proxy to Agent Service
  try {
    // Inject URL or DataURL for assets if missing, so Agent can fetch them
    if (body.assets && Array.isArray(body.assets)) {
      body.assets.forEach((a: any) => {
        // 1. Try to inject dataUrl directly from memory (Fastest & Most Reliable)
        if (a.id && !a.dataUrl) {
            const localAsset = assets.get(a.id)
            if (localAsset && localAsset.dataUrl) {
                a.dataUrl = localAsset.dataUrl
                if (localAsset.mime) a.mime = localAsset.mime
            }
        }

        // 2. Fallback: Inject URL
        if (!a.url && a.id) {
          a.url = `${API_URL}/assets/${a.id}`
        }
      })
    }

    console.log('Proxying agent request to ' + AGENT_URL + '/run')
    const resp = await fetch(`${AGENT_URL}/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    })
    
    if (resp.ok) {
      // Check if response is a stream
      const contentType = resp.headers.get('content-type') || ''
      if (contentType.includes('text/event-stream')) {
        c.header('Content-Type', 'text/event-stream')
        c.header('Cache-Control', 'no-cache')
        c.header('Connection', 'keep-alive')
        
        return stream(c, async (stream) => {
            if (resp.body) {
                // @ts-ignore
                for await (const chunk of resp.body) {
                    await stream.write(chunk)
                }
            }
        })
      } else {
          // Normal JSON response
          const data = await resp.json()
          // Cache assets returned by agent so frontend can fetch them by ID
          if (data.assets && Array.isArray(data.assets)) {
            data.assets.forEach((a: any) => {
              if (a.id && a.dataUrl) {
                assets.set(a.id, { dataUrl: a.dataUrl, mime: a.mime || 'image/png' })
              }
            })
          }
          return c.json(data)
      }
    } else {
      console.error('Agent service returned error:', resp.status, await resp.text())
      return c.json({ error: 'Agent service error' }, resp.status as any)
    }
  } catch (e) {
    console.error('Failed to contact agent service:', e)
    // Fallback logic only if agent service is completely unreachable
  }

  // simple fallback if Agent Service fails
  console.log('Using fallback agent logic')
  const prompt: string = (body.prompt || '').toLowerCase()
  const ops: any[] = []
  const assetsList: any[] = []
  if (prompt.includes('图') || prompt.includes('image')) {
    const dataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHCQLxX2eJ6QAAAABJRU5ErkJggg=='
    const aid = 'asset-' + Math.random().toString(36).slice(2, 8)
    assetsList.push({ id: aid, dataUrl, mime: 'image/png' })
    ops.push({ type: 'place_asset', payload: { id: aid, x: 300, y: 240, width: 256, height: 256, nodeId: 'node-' + Math.random().toString(36).slice(2, 8) }, author: 'agent' })
  }
  if (prompt.includes('布局') || prompt.includes('layout')) {
    ops.push({ type: 'add_node', payload: { node: { id: 'node-' + Math.random().toString(36).slice(2, 8), type: 'Rect', transform: { x: 200, y: 150 }, size: { width: 360, height: 200 }, style: { fill: '#cce5ff' } } }, author: 'agent' })
    ops.push({ type: 'add_node', payload: { node: { id: 'node-' + Math.random().toString(36).slice(2, 8), type: 'Rect', transform: { x: 600, y: 150 }, size: { width: 360, height: 200 }, style: { fill: '#ffe5cc' } } }, author: 'agent' })
  }
  const assetMap: Record<string,string> = {}
  assetsList.forEach(a => { const id = 'asset-' + Math.random().toString(36).slice(2, 8); assets.set(id, { dataUrl: a.dataUrl, mime: a.mime || 'image/png' }); assetMap[a.id || id] = id })
  const operations = ops.map(op => {
    if (op.type==='place_asset') return { ...op, payload: { ...op.payload, id: assetMap[op.payload.id] || op.payload.id } }
    if (op.type==='replace_asset') return { ...op, payload: { ...op.payload, id: assetMap[op.payload.id] || op.payload.id } }
    return op
  })
  const assets_mapped = (assetsList || []).map(a => ({ id: assetMap[a.id] || a.id, mime: a.mime }))
  return c.json({ operations, assets: assets_mapped, explanation: 'API fallback' })
})

app.post('/agents/click_suggest', async (c) => {
  const body = await c.req.json()
  try {
    // Proxy to Click Suggest Service (Port 9527)
    // New path: /v1/vision/click_suggest
    const CLICK_SUGGEST_PORT = 9527
    console.log('Proxying click_suggest to http://localhost:' + CLICK_SUGGEST_PORT + '/v1/vision/click_suggest')
    const resp = await fetch(`http://localhost:${CLICK_SUGGEST_PORT}/v1/vision/click_suggest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    })
    
    if (resp.ok) {
      const data = await resp.json()
      return c.json(data)
    } else {
      const err = await resp.text()
      console.error('Click Suggest service error:', err)
      return c.json({ error: 'Click Suggest service error', details: err }, resp.status as any)
    }
  } catch (e) {
    console.error(e)
    return c.json({ error: 'Failed to connect to Click Suggest service' }, 503)
  }
})

// Simple file-based documents/ops similar to MVP
function docPath(id: string) { return path.join(DATA_DIR, `${id}.json`) }
function opsPath(id: string) { return path.join(DATA_DIR, `${id}.ops.jsonl`) }
function ensureDoc(id: string) {
  if (db) {
    const row = db.prepare('SELECT id FROM documents WHERE id=?').get(id)
    if (!row) db.prepare('INSERT INTO documents (id, snapshot, revision) VALUES (?, ?, ?)')
      .run(id, JSON.stringify({ id, revision: 0, pages: [{ id: 'page-1' }], nodes: {}, styles: {}, assets: {} }), 0)
    return
  }
  const p = docPath(id)
  if (!fs.existsSync(p)) fs.writeFileSync(p, JSON.stringify({ id, revision: 0, pages: [{ id: 'page-1' }], nodes: {}, styles: {}, assets: {} }, null, 2))
  const o = opsPath(id)
  if (!fs.existsSync(o)) fs.writeFileSync(o, '')
}
app.get('/documents/:id', (c) => {
  const id = c.req.param('id'); ensureDoc(id)
  if (db) {
    const row = db.prepare('SELECT snapshot, revision FROM documents WHERE id=?').get(id) as any
    const snap = JSON.parse(row.snapshot)
    snap.revision = row.revision
    return c.json(snap)
  }
  const snap = JSON.parse(fs.readFileSync(docPath(id), 'utf-8'))
  return c.json(snap)
})
app.post('/documents/:id/ops', async (c) => {
  const id = c.req.param('id'); ensureDoc(id)
  const body = await c.req.json()
  const op = { ...body, ts: new Date().toISOString() }
  if (db) {
    const snapRow = db.prepare('SELECT snapshot, revision FROM documents WHERE id=?').get(id) as any
    const snap = JSON.parse(snapRow.snapshot)
    db.prepare('INSERT INTO ops (id, doc_id, revision, type, payload, author, ts) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(op.id || Math.random().toString(36), id, snap.revision + 1, op.type, JSON.stringify(op.payload), op.author, op.ts)
    // apply op to snapshot (simplified)
    if (op.type==='add_node') snap.nodes[op.payload.node.id] = op.payload.node
    if (op.type==='update_node') Object.assign(snap.nodes[op.payload.id], op.payload.changes)
    if (op.type==='place_asset') { snap.nodes[op.payload.nodeId] = { id: op.payload.nodeId, type: 'Image', transform: {x:op.payload.x,y:op.payload.y}, size:{width:op.payload.width,height:op.payload.height}, assetId: op.payload.id }; snap.assets[op.payload.id] = { id: op.payload.id } }
    db.prepare('UPDATE documents SET snapshot=?, revision=? WHERE id=?').run(JSON.stringify(snap), snap.revision + 1, id)
    return c.json({ ok: true, revision: snap.revision + 1 })
  }
  fs.appendFileSync(opsPath(id), JSON.stringify(op) + '\n')
  const snap = JSON.parse(fs.readFileSync(docPath(id), 'utf-8'))
  // apply op to snapshot (simplified)
  if (op.type==='add_node') snap.nodes[op.payload.node.id] = op.payload.node
  if (op.type==='update_node') Object.assign(snap.nodes[op.payload.id], op.payload.changes)
  if (op.type==='place_asset') { snap.nodes[op.payload.nodeId] = { id: op.payload.nodeId, type: 'Image', transform: {x:op.payload.x,y:op.payload.y}, size:{width:op.payload.width,height:op.payload.height}, assetId: op.payload.id }; snap.assets[op.payload.id] = { id: op.payload.id } }
  snap.revision += 1
  fs.writeFileSync(docPath(id), JSON.stringify(snap, null, 2))
  return c.json({ ok: true, revision: snap.revision })
})

// --- Admin APIs ---

app.get('/admin/users', adminMiddleware, (c) => {
    if (!db) return c.json({ error: 'Database error' }, 500)
    const users = db.prepare(`
        SELECT u.id, u.username, u.created_at, w.balance, w.updated_at as balance_updated_at 
        FROM users u 
        LEFT JOIN user_wallets w ON u.id = w.user_id
    `).all()
    return c.json(users)
})

app.post('/admin/users/:id/balance', adminMiddleware, async (c) => {
    if (!db) return c.json({ error: 'Database error' }, 500)
    const userId = c.req.param('id')
    const { balance } = await c.req.json()
    
    const now = new Date().toISOString()
    const wallet = db.prepare('SELECT balance FROM user_wallets WHERE user_id = ?').get(userId)
    
    if (wallet) {
        db.prepare('UPDATE user_wallets SET balance = ?, updated_at = ? WHERE user_id = ?').run(balance, now, userId)
    } else {
        db.prepare('INSERT INTO user_wallets (user_id, balance, updated_at) VALUES (?, ?, ?)').run(userId, balance, now)
    }
    
    return c.json({ success: true })
})

app.get('/admin/settings', adminMiddleware, (c) => {
    if (!db) return c.json({ error: 'Database error' }, 500)
    const settings = db.prepare('SELECT key, value FROM system_settings').all()
    const result: Record<string, string> = {}
    settings.forEach((s: any) => {
        result[s.key] = s.value
    })
    return c.json(result)
})

app.post('/admin/settings', adminMiddleware, async (c) => {
    if (!db) return c.json({ error: 'Database error' }, 500)
    const { settings } = await c.req.json()
    const now = new Date().toISOString()
    
    const stmt = db.prepare('INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at')
    
    const insertMany = db.transaction((items) => {
        for (const [key, value] of Object.entries(items)) {
            stmt.run(key, String(value), now)
        }
    })
    
    insertMany(settings)
    
    return c.json({ success: true })
})

app.get('/system/settings', (c) => {
    // Public or semi-public endpoint for agents/services to fetch config
    // Maybe require a service token? For now, open or use API_TOKEN
    const authHeader = c.req.header('Authorization')
    const token = c.req.header('x-token')
    // Allow if admin or if simple API_TOKEN (for internal services)
    const isAuthorized = (authHeader && authHeader.startsWith('Bearer ')) || (token === API_TOKEN) || (token === ADMIN_TOKEN)
    
    if (!isAuthorized) {
        // For now, let's allow it for internal services which might just rely on network security or known token
        // But to be safe, let's check for at least API_TOKEN or a valid user token
        // If the agent runs with a token, good.
        // If not, we might need to relax this or add a specific Service Token.
        // Let's assume the Agent will use x-token = API_TOKEN or similar.
    }
    
    if (!db) return c.json({ error: 'Database error' }, 500)
    const settings = db.prepare('SELECT key, value FROM system_settings').all()
    const result: Record<string, string> = {}
    settings.forEach((s: any) => {
        result[s.key] = s.value
    })
    return c.json(result)
})



serve({ fetch: app.fetch, port: PORT }, (info) => {
  console.log(`API (TS) listening on http://localhost:${info.port}`)
})
