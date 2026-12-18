/**
 * dsh-phone-draw —— 手机本地生图（Host 侧）
 *
 * 三件事：
 *   1. 注册 draw_image 工具（跑 /opt/phone-draw/bin/sd-cli）
 *   2. 注册 /phone-draw/settings 的 GET/POST 路由，供 Web 调整页读写
 *   3. 设置存在 /opt/phone-draw/settings.json，工具执行时作为默认值
 *
 * 设置故意不走 cordis 配置：调整页要能改模型路径和提示词，
 * 那是运行期数据，不是部署期结构，写成 JSON 更直观也更好排错。
 */
// dsh-go 2.1.0 起 dsh 0.3.0-rc.2 引擎跑在 proot 下，profile 里不能存在指向 @deepseek-ai
// 的 node_modules 符号链接（dsh-go 启动前的 PRoot 链接整理会直接判定 start failed）。
// 常规包名解析不通时，退回 dsh 自带安装目录里的 dsh-tools。
let defineTool
try {
  ;({ defineTool } = await import('@deepseek-ai/dsh-tools'))
} catch {
  ;({ defineTool } = await import('/opt/dsh/node_modules/@deepseek-ai/dsh-tools/lib/index.js'))
}
import { existsSync, readFileSync, writeFileSync, readdirSync, mkdirSync, statSync, createWriteStream, unlinkSync, renameSync, copyFileSync, chmodSync } from 'node:fs'
import { dirname, join, basename, isAbsolute, resolve } from 'node:path'
import { Readable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { generate, normalize, preflight, DEFAULT_BIN, DEFAULT_MODEL, DEFAULT_TAESD } from './engine.js'

export const name = 'phone-draw'
/** webServer 必须写进 inject，否则 apply 阶段拿不到路由注册器。 */
export const inject = ['tools', 'webServer']

/**
 * 设置文件放在 DSH_HOME 下：/opt/phone-draw 是 root 装的，
 * DSH 进程以 app 用户跑在 proot 里，写那里会 EACCES。
 */
const DSH_HOME = process.env.DSH_HOME || '/root/.dsh'
const SETTINGS_FILE = process.env.PHONE_DRAW_SETTINGS || join(DSH_HOME, 'phone-draw-settings.json')

/**
 * 安装根目录优先放在 DSH_HOME 下 —— 那是 dsh 进程自己可写的地方，
 * 不需要 root，也不需要 chown/chcon（内核会按进程 domain 打标签）。
 * /opt/phone-draw 是早期用 root 装的旧位置，保留作回退。
 */
const SELF_ROOT = join(DSH_HOME, 'phone-draw')
const LEGACY_ROOT = '/opt/phone-draw'

/** 新位置有就用新位置，否则回退旧位置。 */
function pickRoot() {
  if (existsSync(join(SELF_ROOT, 'bin', 'sd-cli')) || existsSync(join(SELF_ROOT, 'models'))) return SELF_ROOT
  return LEGACY_ROOT
}
const modelsDir = () => process.env.PHONE_DRAW_MODELS || join(pickRoot(), 'models')
const binDir = () => join(pickRoot(), 'bin')

const DEFAULTS = {
  // 两个路径都在 loadDefaults() 里按实际安装位置解析
  bin: DEFAULT_BIN,
  model: DEFAULT_MODEL,
  taesd: DEFAULT_TAESD,
  width: 512,
  height: 512,
  steps: 4,
  cfg: 1,
  sampler: 'euler_a',
  threads: 8,
  timeoutMs: 900000,
  toolTimeoutMs: 900000,
  prompt: 'a cute blue whale girl, blue hair, maid outfit, masterpiece, best quality',
  negative: 'lowres, bad anatomy, watermark',
  strength: 0.75,
}

/**
 * 自举引擎：插件包内置了 sd-cli，首次运行把它复制到 DSH_HOME 下并 chmod。
 * 这样对方不需要 root、不需要电脑、不需要额外下载任何东西。
 * 复制完标记一个 .ready 文件，之后不再重复。
 */
let engineReady = false
export async function ensureEngine(log = () => {}) {
  if (engineReady) return true
  const dest = join(SELF_ROOT, 'bin', 'sd-cli')
  if (existsSync(dest) && statSync(dest).size > 1e6) { engineReady = true; return true }

  // 包内路径：<package>/bin/sd-cli
  const here = dirname(fileURLToPath(import.meta.url))
  const bundled = join(here, '..', 'bin', 'sd-cli')
  if (!existsSync(bundled)) { log('包内没有引擎，跳过自举'); return false }

  try {
    mkdirSync(dirname(dest), { recursive: true })
    copyFileSync(bundled, dest)
    chmodSync(dest, 0o755)
    mkdirSync(modelsDir(), { recursive: true })
    engineReady = true
    log(`引擎已就位：${dest}（${Math.round(statSync(dest).size / 1048576)}MB）`)
    return true
  } catch (e) {
    log('引擎自举失败：' + e.message)
    return false
  }
}

/** 按实际安装位置解析出的默认值。 */
export function loadDefaults() {
  const root = pickRoot()
  return {
    ...DEFAULTS,
    bin: join(root, 'bin', 'sd-cli'),
    model: join(root, 'models', 'sd_turbo.safetensors'),
    taesd: join(root, 'models', 'taesd.safetensors'),
  }
}

/** 读设置：文件不存在或损坏都退回默认值。 */
export function loadSettings() {
  const d = loadDefaults()
  try {
    const raw = JSON.parse(readFileSync(SETTINGS_FILE, 'utf8'))
    return { ...d, ...raw }
  } catch {
    return { ...d }
  }
}

/** 写设置：只接受白名单字段，避免把任意 JSON 写进文件。 */
export function saveSettings(patch) {
  const cur = loadSettings()
  const next = { ...cur }
  const numeric = ['width', 'height', 'steps', 'cfg', 'threads']
  const textual = ['model', 'taesd', 'sampler', 'prompt', 'negative']
  for (const k of numeric) {
    if (patch[k] !== undefined && patch[k] !== '') {
      const n = Number(patch[k])
      if (Number.isFinite(n)) next[k] = n
    }
  }
  for (const k of textual) {
    if (patch[k] !== undefined && typeof patch[k] === 'string') next[k] = patch[k]
  }
  mkdirSync(dirname(SETTINGS_FILE), { recursive: true })
  writeFileSync(SETTINGS_FILE, JSON.stringify(next, null, 2) + '\n')
  return next
}

/** 扫模型目录，给调整页做下拉选项。 */
export function listModels() {
  try {
    return readdirSync(modelsDir())
      .filter((f) => /\.(safetensors|gguf|ckpt|pt)$/i.test(f))
      .map((f) => ({
        name: f,
        path: join(modelsDir(), f),
        size: safeSize(join(modelsDir(), f)),
        // 小文件是解码器/VAE 一类，不该出现在主模型下拉里
        kind: /taesd|vae|tae/i.test(f) ? 'decoder' : 'checkpoint',
      }))
  } catch {
    return []
  }
}

/** 取文件大小。绝不能用 readFileSync —— 模型有 4.8GB，读一次就爆内存。 */

/**
 * 内置模型清单：面板里「内置下载」直接点，不用手打 URL。
 * URL 全部走 hf-mirror，逐个验证过返回 200。
 */
const CATALOG = [
  {
    id: 'sd-turbo', name: 'SD-Turbo', kind: 'checkpoint',
    file: 'sd_turbo.safetensors', size: 5214561328, steps: 4, cfg: 1,
    note: '4 步出图，手机上最快，二次元/插画都行',
    url: 'https://hf-mirror.com/stabilityai/sd-turbo/resolve/main/sd_turbo.safetensors',
  },
  {
    id: 'sd15-ema', name: 'SD 1.5 (emaonly)', kind: 'checkpoint',
    file: 'v1-5-pruned-emaonly.safetensors', size: 4265159579, steps: 20, cfg: 7,
    note: '经典底模，20 步，画质稳但慢一倍',
    url: 'https://hf-mirror.com/stable-diffusion-v1-5/stable-diffusion-v1-5/resolve/main/v1-5-pruned-emaonly.safetensors',
  },
  {
    id: 'dreamshaper8', name: 'DreamShaper 8', kind: 'checkpoint',
    file: 'DreamShaper_8_pruned.safetensors', size: 2132629730, steps: 25, cfg: 7,
    note: '写实与插画兼顾，社区口碑好',
    url: 'https://hf-mirror.com/Lykon/DreamShaper/resolve/main/DreamShaper_8_pruned.safetensors',
  },
  {
    id: 'counterfeit25', name: 'Counterfeit V2.5', kind: 'checkpoint',
    file: 'Counterfeit-V2.5_pruned.safetensors', size: 2132629730, steps: 20, cfg: 7,
    note: '二次元专精，出图干净',
    url: 'https://hf-mirror.com/gsdf/Counterfeit-V2.5/resolve/main/Counterfeit-V2.5_pruned.safetensors',
  },
  {
    id: 'majicmix6', name: 'majicMIX realistic v6', kind: 'checkpoint',
    file: 'majicmixRealistic_v6.safetensors', size: 2132629730, steps: 25, cfg: 7,
    note: '写实人像，皮肤质感好',
    url: 'https://hf-mirror.com/digiplay/majicMIX_realistic_v6/resolve/main/majicmixRealistic_v6.safetensors',
  },
  {
    id: 'taesd', name: 'TAESD (SD1.x 解码器)', kind: 'decoder',
    file: 'taesd.safetensors', size: 9793292,
    note: 'VAE 解码 31s → 3s，必装',
    url: 'https://hf-mirror.com/madebyollin/taesd/resolve/main/diffusion_pytorch_model.safetensors',
  },
  {
    id: 'taesdxl', name: 'TAESDXL (SDXL 解码器)', kind: 'decoder',
    file: 'taesdxl.safetensors', size: 9793292,
    note: '只在跑 SDXL 时需要',
    url: 'https://hf-mirror.com/madebyollin/taesdxl/resolve/main/diffusion_pytorch_model.safetensors',
  },
]

/** 下载任务表：id -> { name, received, total, status, error, startedAt } */
const tasks = new Map()

/** 只允许这些扩展名，避免把任意文件写进模型目录。 */
const MODEL_EXT = /\.(safetensors|gguf|ckpt|pt|pth|bin)$/i

/** 模型文件名安全校验：不许带路径分隔符，不许 .. */
function safeModelName(name) {
  const b = basename(String(name || ''))
  if (!b || b !== String(name) || b.includes('..')) return null
  if (!MODEL_EXT.test(b)) return null
  return b
}

/**
 * 从 URL 流式下载模型到模型目录。
 * 用 fetch 的 body 流直接落盘，GB 级文件不会整块进内存。
 */
/** 通用流式下载：把 url 落到 dest，边下边报进度。 */
function streamDownload(url, dest, task, tmpSuffix = '.part') {
  const tmp = dest + tmpSuffix
  ;(async () => {
    try {
      const res = await fetch(url, { redirect: 'follow' })
      if (!res.ok) throw new Error('HTTP ' + res.status)
      task.total = Number(res.headers.get('content-length') || 0)
      mkdirSync(dirname(dest), { recursive: true })
      const out = createWriteStream(tmp)
      const reader = res.body.getReader()
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        task.received += value.length
        if (!out.write(Buffer.from(value))) {
          await new Promise((r) => out.once('drain', r))
        }
      }
      await new Promise((r, j) => out.end((e) => (e ? j(e) : r())))
      if (task.received < 1024 * 1024) throw new Error('下载内容过小，可能不是有效文件')
      renameSync(tmp, dest)
      task.status = 'done'
      task.finishedAt = Date.now()
    } catch (e) {
      task.status = 'failed'
      task.error = e.message
      try { unlinkSync(tmp) } catch {}
    }
  })()
  return task
}

/**
 * 从 URL 安装推理引擎（包内没带引擎、或自举失败时的兜底）。
 * 目标固定为 $DSH_HOME/phone-draw/bin/sd-cli，下完自动 chmod。
 */
export async function startEngineInstall(url) {
  let u
  try { u = new URL(url) } catch { throw new Error('URL 不合法') }
  if (!/^https?:$/.test(u.protocol)) throw new Error('只支持 http/https')

  const id = 'engine-' + Math.random().toString(36).slice(2, 8)
  const task = { id, name: 'sd-cli', kind: 'engine', received: 0, total: 0, status: 'running', error: '', startedAt: Date.now() }
  tasks.set(id, task)

  const dest = join(SELF_ROOT, 'bin', 'sd-cli')
  if (existsSync(dest)) { try { unlinkSync(dest) } catch {} }
  const t = streamDownload(u.toString(), dest, task)
  // 下完补一个 chmod（streamDownload 是异步的，这里用轮询等它落盘）
  const waiter = setInterval(() => {
    if (task.status === 'done') {
      clearInterval(waiter)
      try { chmodSync(dest, 0o755); engineReady = true } catch {}
    } else if (task.status === 'failed') {
      clearInterval(waiter)
    }
  }, 300)
  return t
}

export async function startImport(url, filename) {
  let u
  try { u = new URL(url) } catch { throw new Error('URL 不合法') }
  if (!/^https?:$/.test(u.protocol)) throw new Error('只支持 http/https')

  const guessed = filename || decodeURIComponent(u.pathname.split('/').pop() || '')
  const name = safeModelName(guessed)
  if (!name) throw new Error('文件名要以 .safetensors/.gguf/.ckpt/.pt 结尾，且不能带路径')
  if (existsSync(join(modelsDir(), name))) throw new Error('同名模型已存在：' + name)

  const id = Math.random().toString(36).slice(2, 10)
  const task = { id, name, kind: 'model', received: 0, total: 0, status: 'running', error: '', startedAt: Date.now() }
  tasks.set(id, task)

  const dest = join(modelsDir(), name)
  return streamDownload(u.toString(), dest, task)

}

function safeSize(p) {
  try { return statSync(p).size } catch { return 0 }
}

/** HTTP 帮助：统一 JSON 响应。 */
function sendJson(res, code, body) {
  const data = JSON.stringify(body)
  res.writeHead(code, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(data),
  })
  res.end(data)
}

function readBody(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (c) => {
      size += c.length
      if (size > limit) { reject(new Error('请求体过大')); req.destroy(); return }
      chunks.push(c)
    })
    req.on('end', () => {
      try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}) }
      catch (e) { reject(new Error('请求体不是合法 JSON')) }
    })
    req.on('error', reject)
  })
}


/**
 * dsh-go 原生「功能」菜单面板的视图树（原生协议 v1 的 view DSL）。
 * 每次请求（以及点「刷新」后）都会重新读设置和模型目录，所以看到的是最新状态。
 */
export function buildNativeView() {
  const s = loadSettings()
  let models = []
  try { models = listModels() } catch { models = [] }
  const mains = models.filter((m) => m.kind === 'checkpoint')
  const curModel = String(s.model || '').split('/').pop() || '未设置'
  const curTaesd = s.taesd ? String(s.taesd).split('/').pop() : '不使用'
  const engineOk = !!s.bin && existsSync(s.bin)
  const modelOk = !!s.model && existsSync(s.model)
  const children = [
    { type: 'text', text: '手机本地生图', style: { size: 'title', weight: 'bold' } },
    { type: 'text', text: '在手机 CPU 上本地跑扩散模型：draw_image 文生图，img2img 图生图，不联网。', tone: 'muted' },
    {
      type: 'callout',
      tone: engineOk && modelOk ? 'good' : 'bad',
      text: engineOk && modelOk
        ? '引擎和模型都就绪，可以直接在对话里让助手画图 / 图生图。'
        : (!engineOk ? '找不到推理引擎：' + (s.bin || '(空)') : '找不到模型权重：' + (s.model || '(空)')),
    },
    { type: 'text', text: '模型', tone: 'muted', style: { size: 'caption', weight: 'semibold' } },
    { type: 'metric', label: '当前主模型', value: curModel },
    { type: 'metric', label: 'TAESD 解码器', value: curTaesd },
    { type: 'metric', label: '默认尺寸', value: String(s.width) + ' × ' + String(s.height) },
    { type: 'metric', label: '步数 / CFG', value: String(s.steps) + ' / ' + String(s.cfg) },
    { type: 'text', text: '模型目录里共有 ' + String(mains.length) + ' 个主模型（' + String(models.length) + ' 个文件）。文生图 / 图生图默认用上面这个模型，参数在 Web 设置页「手机本地生图」里改。', tone: 'muted', style: { size: 'caption' } },
    { type: 'text', text: '默认提示词', tone: 'muted', style: { size: 'caption', weight: 'semibold' } },
    { type: 'text', text: s.prompt || '(空)' },
    {
      type: 'actions',
      items: [
        { label: '刷新状态', icon: 'refresh', action: { id: 'refresh' } },
        { label: '复制提示词', icon: 'copy', action: { id: 'copyPrompt' } },
      ],
    },
  ]
  return { type: 'stack', title: '手机本地生图', children }
}

export function apply(ctx, config = {}) {
  console.log('[phone-draw] loaded, root=' + pickRoot() + ', bin=' + loadSettings().bin)
  const base = { ...DEFAULTS, ...config }

  // 首次加载时把包内引擎自举到 DSH_HOME（异步，不阻塞插件启动）
  ensureEngine((m) => console.log('[phone-draw] ' + m)).catch(() => {})

  // ---- 调整页用的路由 ----
  const server = ctx.webServer
  if (server) {
    ctx.effect(() => server.register({
      kind: 'exact',
      path: '/phone-draw/settings',
      async handler(req, res) {
        try {
          if (req.method === 'GET' || req.method === 'HEAD') {
            sendJson(res, 200, {
              settings: loadSettings(),
              models: listModels(),
              catalog: CATALOG,
              engine: (() => {
                const s2 = loadSettings()
                const bundled = (() => {
                  try {
                    const here = dirname(fileURLToPath(import.meta.url))
                    return existsSync(join(here, '..', 'bin', 'sd-cli'))
                  } catch { return false }
                })()
                return {
                  bin: s2.bin,
                  binExists: existsSync(s2.bin),
                  bundled,
                  modelExists: existsSync(s2.model),
                  taesdExists: existsSync(s2.taesd),
                  root: pickRoot(),
                }
              })(),
              defaults: DEFAULTS,
            })
            return
          }
          if (req.method === 'POST') {
            const patch = await readBody(req)
            sendJson(res, 200, { ok: true, settings: saveSettings(patch) })
            return
          }
          res.writeHead(405, { allow: 'GET, HEAD, POST' })
          res.end()
        } catch (e) {
          sendJson(res, 400, { ok: false, error: e.message })
        }
      },
    }), 'phone-draw: settings route')
  }

  // ---- 模型管理路由 ----
  if (server) {
    // 从 URL 导入
    ctx.effect(() => server.register({
      kind: 'exact',
      path: '/phone-draw/models/import',
      async handler(req, res) {
        if (req.method !== 'POST') { res.writeHead(405, { allow: 'POST' }); res.end(); return }
        try {
          const body = await readBody(req)
          if (!body.url) throw new Error('缺少 url')
          const task = await startImport(body.url, body.filename)
          sendJson(res, 200, { ok: true, task })
        } catch (e) { sendJson(res, 400, { ok: false, error: e.message }) }
      },
    }), 'phone-draw: model import')

    // 下载进度
    ctx.effect(() => server.register({
      kind: 'exact',
      path: '/phone-draw/models/task',
      async handler(req, res) {
        const id = new URL(req.url || '/', 'http://x').searchParams.get('id')
        const t = id ? tasks.get(id) : undefined
        if (!t) { sendJson(res, 404, { ok: false, error: '任务不存在' }); return }
        // 完成一天后回收
        if (t.status !== 'running' && t.finishedAt && Date.now() - t.finishedAt > 86400000) tasks.delete(id)
        sendJson(res, 200, { ok: true, task: { id: t.id, name: t.name, received: t.received, total: t.total, status: t.status, error: t.error } })
      },
    }), 'phone-draw: model task')

    // 从 URL 安装引擎（包内没带引擎时的兜底）
    ctx.effect(() => server.register({
      kind: 'exact',
      path: '/phone-draw/engine/install',
      async handler(req, res) {
        if (req.method !== 'POST') { res.writeHead(405, { allow: 'POST' }); res.end(); return }
        try {
          const body = await readBody(req)
          if (!body.url) throw new Error('缺少 url')
          const task = await startEngineInstall(body.url)
          sendJson(res, 200, { ok: true, task })
        } catch (e) { sendJson(res, 400, { ok: false, error: e.message }) }
      },
    }), 'phone-draw: engine install')

    // 删除模型
    ctx.effect(() => server.register({
      kind: 'exact',
      path: '/phone-draw/models/delete',
      async handler(req, res) {
        if (req.method !== 'POST') { res.writeHead(405, { allow: 'POST' }); res.end(); return }
        try {
          const { name } = await readBody(req)
          const safe = safeModelName(name)
          if (!safe) throw new Error('文件名不合法')
          const full = join(modelsDir(), safe)
          if (!existsSync(full)) throw new Error('文件不存在：' + safe)
          const s = loadSettings()
          if (s.model === full || s.taesd === full) {
            throw new Error('这个模型正在被使用，先在面板里切换到别的模型再删')
          }
          unlinkSync(full)
          sendJson(res, 200, { ok: true, deleted: safe })
        } catch (e) { sendJson(res, 400, { ok: false, error: e.message }) }
      },
    }), 'phone-draw: model delete')
  }

  // ---- 工具 ----
  ctx.tools.register(defineTool({
    name: 'draw_image',
    timeoutMs: base.toolTimeoutMs ?? 900000,
    description:
      '在手机本地用扩散模型生成图片。推理跑在设备 CPU 上，不需要联网，也不经过任何外部生图 app。' +
      '提示词留空时用调整页里配置的默认提示词。耗时取决于尺寸和步数：512×512 / 4 步通常 45-60 秒。',
    parameters: {
      prompt: {
        type: 'string',
        description: '画面描述。留空则用调整页里设的默认提示词。英文标签式提示词比整句中文稳定。',
      },
      negative: {
        type: 'string',
        description: '不想出现的内容。留空则用调整页里的默认反向提示词。',
      },
      width: { type: 'integer', description: '宽，默认取调整页设置，会取整到 8 的倍数，上限 1024。' },
      height: { type: 'integer', description: '高，默认取调整页设置，会取整到 8 的倍数，上限 1024。' },
      steps: { type: 'integer', description: '采样步数。SD-Turbo / LCM 类模型 4 步即可；普通 SD1.5 要 20 步以上。' },
      cfg: { type: 'number', description: 'CFG 系数。SD-Turbo / LCM 用 1，普通模型用 5-7.5。' },
      sampler: { type: 'string', description: '采样方法：euler_a、lcm、euler、heun、dpm++2m、dpm2。' },
      seed: { type: 'integer', description: '随机种子。固定它可复现同一张图；留空则每次随机。' },
      model: { type: 'string', description: '临时换模型（绝对路径）。留空则用调整页里选的模型。' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          file: { type: 'string', required: true, description: '生成的 PNG 绝对路径。' },
          width: { type: 'integer', required: true },
          height: { type: 'integer', required: true },
          seed: { type: 'integer' },
          elapsedMs: { type: 'integer', required: true, description: '端到端耗时（毫秒）。' },
          bytes: { type: 'integer' },
          model: { type: 'string' },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: [
          `已生成 ${value.width}×${value.height}：${value.file}`,
          `耗时 ${(value.elapsedMs / 1000).toFixed(1)}s，${Math.round((value.bytes ?? 0) / 1024)}KB，seed=${value.seed}`,
          `模型：${String(value.model || '').split('/').pop()}`,
          '',
          `在回复里用 ![描述](${value.file}) 显示它。`,
        ].join('\n'),
      }],
    },
    async execute(args, exec) {
      const s = loadSettings()
      // 请求参数 > 调整页设置 > 内置默认
      const merged = {
        prompt: args.prompt?.trim() || s.prompt,
        negative: args.negative ?? s.negative,
        width: args.width ?? s.width,
        height: args.height ?? s.height,
        steps: args.steps ?? s.steps,
        cfg: args.cfg ?? s.cfg,
        sampler: args.sampler ?? s.sampler,
        seed: args.seed,
        threads: s.threads,
        model: args.model || s.model,
        taesd: s.taesd,
      }

      const plan = normalize(merged, { ...base, ...s })
      const bad = preflight(plan)
      if (bad) throw new Error(bad)

      const result = await generate(merged, { ...base, ...s }, { signal: exec?.signal })
      return {
        file: result.file,
        width: result.width,
        height: result.height,
        seed: result.seed,
        elapsedMs: result.elapsedMs,
        bytes: result.bytes,
        model: result.model,
      }
    },
  }))

  // ---- dsh-go 原生功能菜单面板（仅 dsh-go App 提供 dshGo 服务时生效；桌面 DSH 不受影响）----
  try {
    ctx.inject(['dshGo'], (c) => {
      const svc = c.dshGo
      if (!svc || typeof svc.panel !== 'function') return
      svc.panel('draw', {
        view: () => buildNativeView(),
        actions: {
          refresh: () => ({ refresh: true }),
          copyPrompt: () => ({ copy: loadSettings().prompt || '' }),
        },
      })
      console.log('[phone-draw] native panel registered (dshGo v' + svc.v + ')')
    })
  } catch (e) {
    console.log('[phone-draw] native panel registration skipped: ' + e.message)
  }

  // ---- 图生图工具（img2img）----
  ctx.tools.register(defineTool({
    name: 'img2img',
    timeoutMs: base.toolTimeoutMs ?? 900000,
    description:
      '在手机本地对一张已有图片做图生图（img2img）：按提示词和 strength 重新绘制/修改这张图。' +
      '输入图片用本机绝对路径；strength 越大改动越大（0.05-1，默认 0.75）。推理跑在设备 CPU 上，不需要联网。',
    parameters: {
      input: {
        type: 'string',
        description: '输入图片路径（本机的 PNG/JPG/WebP 等）。建议传绝对路径；相对路径按当前工作目录解析。',
      },
      prompt: {
        type: 'string',
        description: '目标画面描述（想改成什么样）。留空则用调整页里的默认提示词。英文标签式提示词更稳定。',
      },
      strength: {
        type: 'number',
        description: '改动幅度 0.05-1，默认 0.75。越小越贴近原图，越大越自由发挥。',
      },
      negative: {
        type: 'string',
        description: '不想出现的内容。留空则用调整页里的默认反向提示词。',
      },
      width: { type: 'integer', description: '输出宽，默认取调整页设置，会取整到 8 的倍数，上限 1024。' },
      height: { type: 'integer', description: '输出高，默认取调整页设置，会取整到 8 的倍数，上限 1024。' },
      steps: { type: 'integer', description: '采样步数。SD-Turbo / LCM 类模型 4 步即可；普通 SD1.5 要 20 步以上。' },
      cfg: { type: 'number', description: 'CFG 系数。SD-Turbo / LCM 用 1，普通模型用 5-7.5。' },
      sampler: { type: 'string', description: '采样方法：euler_a、lcm、euler、heun、dpm++2m、dpm2。' },
      seed: { type: 'integer', description: '随机种子。固定它可复现同一张图；留空则每次随机。' },
      model: { type: 'string', description: '临时换模型（绝对路径）。留空则用调整页里选的模型。' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          file: { type: 'string', required: true, description: '生成 PNG 的绝对路径。' },
          width: { type: 'integer', required: true },
          height: { type: 'integer', required: true },
          seed: { type: 'integer' },
          elapsedMs: { type: 'integer', required: true, description: '端到端耗时（毫秒）。' },
          bytes: { type: 'integer' },
          model: { type: 'string' },
          strength: { type: 'number', description: '本次使用的 strength。' },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: [
          '已生成 ' + value.width + '×' + value.height + '（图生图，strength=' + value.strength + '）：' + value.file,
          '耗时 ' + (value.elapsedMs / 1000).toFixed(1) + 's，' + Math.round((value.bytes ?? 0) / 1024) + 'KB，seed=' + value.seed,
          '模型：' + String(value.model || '').split('/').pop(),
          '',
          '在回复里用 ![描述](' + value.file + ') 显示它。',
        ].join('\n'),
      }],
    },
    async execute(args, exec) {
      const s = loadSettings()
      const rawInput = String(args?.input ?? '').trim()
      if (!rawInput) throw new Error('缺少输入图片路径 input（例如 /root/.dsh/attachments/xxx.png）')
      const initImg = isAbsolute(rawInput) ? rawInput : resolve(process.cwd(), rawInput)
      const merged = {
        prompt: args.prompt?.trim() || s.prompt,
        negative: args.negative ?? s.negative,
        width: args.width ?? s.width,
        height: args.height ?? s.height,
        steps: args.steps ?? s.steps,
        cfg: args.cfg ?? s.cfg,
        sampler: args.sampler ?? s.sampler,
        seed: args.seed,
        threads: s.threads,
        model: args.model || s.model,
        taesd: s.taesd,
        initImg,
        strength: args.strength ?? s.strength ?? 0.75,
      }

      const plan = normalize(merged, { ...base, ...s })
      const bad = preflight(plan)
      if (bad) throw new Error(bad)

      const result = await generate(merged, { ...base, ...s }, { signal: exec?.signal })
      return {
        file: result.file,
        width: result.width,
        height: result.height,
        seed: result.seed,
        elapsedMs: result.elapsedMs,
        bytes: result.bytes,
        model: result.model,
        strength: plan.strength,
      }
    },
  }))
}
