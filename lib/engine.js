/**
 * 推理引擎封装：调用手机本地编译好的 stable-diffusion.cpp `sd-cli`。
 *
 * 设计取舍：
 *   · 每次请求 spawn 一个新进程 —— sd-cli 自带 --run-once，模型用完即释放，
 *     手机内存基线只有 4GB 出头，常驻 2GB 权重会挤掉其他 app；
 *   · 进度只做粗粒度上报（loading / sampling / done），sd-cli 的 step 行格式随版本变，
 *     解析它比不解析更容易出错；
 *   · 失败时把 stderr 尾部原样带回，模型路径写错是这里最常见的坑。
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, statSync, unlinkSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'

/** sd-cli 默认安装位置（install.sh 会放这里）。 */
export const DEFAULT_BIN = '/opt/phone-draw/bin/sd-cli'
/** 默认模型权重。SD-Turbo 是 1-4 步出图的蒸馏模型，手机上性价比最高。 */
export const DEFAULT_MODEL = '/opt/phone-draw/models/sd_turbo.safetensors'
/** TAESD 轻量解码器：VAE 解码从 31s 砍到 2.7s，代价是极细纹理略软。 */
export const DEFAULT_TAESD = '/opt/phone-draw/models/taesd.safetensors'

const MAX_STDERR = 8000

/** 把用户/智能体给的参数收敛成一份确定的推理计划。 */
export function normalize(req = {}, cfg = {}) {
  const width = clampInt(req.width, 128, 1024, cfg.width ?? 512)
  const height = clampInt(req.height, 128, 1024, cfg.height ?? 512)
  const steps = clampInt(req.steps, 1, 60, cfg.steps ?? 4)
  const cfgScale = clampNum(req.cfg, 0.1, 20, cfg.cfg ?? 1)
  const threads = clampInt(req.threads, 1, 16, cfg.threads ?? 4)
  const seed = Number.isInteger(req.seed) ? req.seed : -1
  const sampler = typeof req.sampler === 'string' && req.sampler.trim()
    ? req.sampler.trim()
    : (cfg.sampler ?? 'euler_a')
  const outDir = req.outDir || cfg.outDir || join(tmpdir(), 'phone-draw')
  // 图生图：初始图片路径 + strength（0.05-1，越大越偏离原图；默认 0.75 同 sd-cli）
  const initImg = req.initImg || req.input || cfg.initImg || process.env.PHONE_DRAW_INIT_IMG || ''
  const strength = clampNum(req.strength, 0.05, 1, cfg.strength ?? 0.75)

  return {
    prompt: String(req.prompt ?? '').trim(),
    negative: String(req.negative ?? cfg.negative ?? '').trim(),
    width: round8(width),
    height: round8(height),
    steps,
    cfg: cfgScale,
    threads,
    seed,
    sampler,
    initImg,
    strength,
    bin: req.bin || cfg.bin || process.env.PHONE_DRAW_BIN || DEFAULT_BIN,
    model: req.model || cfg.model || process.env.PHONE_DRAW_MODEL || DEFAULT_MODEL,
    taesd: req.taesd === null ? null : (req.taesd || cfg.taesd || process.env.PHONE_DRAW_TAESD || DEFAULT_TAESD),
    backend: req.backend || cfg.backend || '',
    outDir,
    timeoutMs: clampInt(req.timeoutMs, 10000, 1800000, cfg.timeoutMs ?? 900000),
  }
}

function clampInt(v, lo, hi, dflt) {
  const n = Number.parseInt(v, 10)
  if (!Number.isFinite(n)) return dflt
  return Math.min(hi, Math.max(lo, n))
}

function clampNum(v, lo, hi, dflt) {
  const n = Number(v)
  if (!Number.isFinite(n)) return dflt
  return Math.min(hi, Math.max(lo, n))
}

/** SD 的 UNet 要求边长是 8 的倍数，非 8 倍数会直接报 shape 错。 */
function round8(v) {
  return Math.max(64, Math.round(v / 8) * 8)
}

/** 组装 sd-cli 参数表。导出出来是为了让测试不启动真进程也能断言。 */
export function buildArgs(plan, outPath) {
  const args = [
    '-m', plan.model,
    '-p', plan.prompt,
    '-o', outPath,
    ...(plan.initImg ? ['-i', plan.initImg, '--strength', String(plan.strength)] : []),
    '-W', String(plan.width),
    '-H', String(plan.height),
    '--steps', String(plan.steps),
    '--cfg-scale', String(plan.cfg),
    '-s', String(plan.seed),
    '--sampling-method', plan.sampler,
    '-t', String(plan.threads),
    '--log-level', 'warn',
  ]
  if (plan.negative) args.push('-n', plan.negative)
  // TAESD 只在文件真的存在时才加，避免换部署环境后直接报错
  if (plan.taesd && existsSync(plan.taesd)) args.push('--taesd', plan.taesd)
  if (plan.backend) args.push('--backend', plan.backend)
  return args
}

/** 前置检查：给出比 "ENOENT" 更有用的说明。 */
export function preflight(plan) {
  if (!plan.prompt) {
    return '缺少 prompt。给一句画面描述，英文提示词效果最好。'
  }
  if (!existsSync(plan.bin)) {
    return `找不到 sd-cli：${plan.bin}。先运行插件目录下的 install.sh 编译推理引擎。`
  }
  if (!existsSync(plan.model)) {
    return `找不到模型权重：${plan.model}。install.sh 会把 SD1.5 下到 /opt/phone-draw/models/。`
  }
  if (plan.initImg && !existsSync(plan.initImg)) {
    return `找不到输入图片：${plan.initImg}。请传入本机可读的图片绝对路径。`
  }
  return null
}

/**
 * 跑一次生成。
 * @returns {Promise<{file:string,width:number,height:number,seed:number,elapsedMs:number,stderrTail:string}>}
 */
export async function generate(req, cfg = {}, hooks = {}) {
  const plan = normalize(req, cfg)
  const bad = preflight(plan)
  if (bad) throw new Error(bad)

  mkdirSync(plan.outDir, { recursive: true })
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const outPath = resolve(plan.outDir, `phone-draw-${stamp}.png`)

  const args = buildArgs(plan, outPath)
  const started = Date.now()
  hooks.onStage?.('loading')

  const stderrTail = await new Promise((resolvePromise, reject) => {
    const child = spawn(plan.bin, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, OMP_NUM_THREADS: String(plan.threads) },
    })

    let err = ''
    let out = ''
    let sawSampling = false
    let killedForTimeout = false

    const timer = setTimeout(() => {
      killedForTimeout = true
      child.kill('SIGKILL')
    }, plan.timeoutMs)

    const onAbort = () => child.kill('SIGKILL')
    hooks.signal?.addEventListener('abort', onAbort, { once: true })

    child.stderr.on('data', (b) => {
      err += b.toString()
      if (err.length > MAX_STDERR * 2) err = err.slice(-MAX_STDERR)
      if (!sawSampling && /sampling|step\s+\d+|生成/i.test(err)) {
        sawSampling = true
        hooks.onStage?.('sampling')
      }
    })
    child.stdout.on('data', (b) => { out += b.toString() })

    child.on('error', (e) => {
      clearTimeout(timer)
      hooks.signal?.removeEventListener('abort', onAbort)
      reject(new Error(`启动 ${plan.bin} 失败：${e.message}`))
    })

    child.on('close', (code) => {
      clearTimeout(timer)
      hooks.signal?.removeEventListener('abort', onAbort)
      if (killedForTimeout) {
        reject(new Error(`生成超时（${Math.round(plan.timeoutMs / 1000)}s）。降低尺寸或步数，或调大 timeoutMs。`))
        return
      }
      if (hooks.signal?.aborted) {
        reject(new Error('已中止'))
        return
      }
      resolvePromise({ code, err, out })
    })
  })

  const elapsedMs = Date.now() - started
  const { code, err, out } = stderrTail

  if (!existsSync(outPath)) {
    const tail = (err || out).slice(-1200).trim()
    throw new Error(`sd-cli 退出码 ${code}，没有产出图片。\n${tail}`)
  }
  const size = statSync(outPath).size
  if (size < 1024) {
    try { unlinkSync(outPath) } catch { /* 留着也无所谓 */ }
    throw new Error(`输出文件只有 ${size} 字节，判定为失败。\n${err.slice(-800)}`)
  }

  hooks.onStage?.('done')

  return {
    file: outPath,
    width: plan.width,
    height: plan.height,
    seed: plan.seed,
    elapsedMs,
    bytes: size,
    model: plan.model,
    sampler: plan.sampler,
    steps: plan.steps,
    cfg: plan.cfg,
    stderrTail: err.slice(-600).trim(),
  }
}
