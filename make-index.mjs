#!/usr/bin/env node
/**
 * make-index.mjs —— 生成插件市场索引 market/index.json
 *
 * 用法：
 *   node make-index.mjs https://github.com/<user>/dsh-phone-draw
 *
 * 会读当前 git HEAD 的 commit SHA 填进 versions[0].source.commit，
 * 并把 icon.svg 内联成 data URL。每次发版后重跑一次即可。
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const repoUrl = (process.argv[2] || '').replace(/\/+$/, '')
if (!/^https:\/\/github\.com\/[^/]+\/[^/]+$/.test(repoUrl)) {
  console.error('用法: node make-index.mjs https://github.com/<user>/<repo>')
  process.exit(1)
}

const pkg = JSON.parse(readFileSync(join(here, 'package.json'), 'utf8'))
const icon = 'data:image/svg+xml;base64,' + readFileSync(join(here, 'icon.svg')).toString('base64')

let commit = ''
try {
  commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: here, encoding: 'utf8' }).trim()
} catch {
  console.error('读不到 git HEAD，先 git init && git commit')
  process.exit(1)
}
if (!/^[0-9a-f]{40}$/.test(commit)) {
  console.error('commit 不是 40 位十六进制：' + commit)
  process.exit(1)
}

const publishTimestamp = Math.floor(Date.now() / 1000)

const index = {
  format: 1,
  title: { zh: '手机本地生图', en: 'On-device image generation' },
  description: {
    zh: '在手机 CPU 上跑 stable-diffusion.cpp，dsh-go 的智能体直接调用 draw_image 出图。引擎随包附送，不需要 root。',
    en: 'Run stable-diffusion.cpp on the phone CPU so the dsh-go agent can call draw_image directly. Engine bundled, no root required.',
  },
  metadata: {
    categories: {
      vision: { title: { zh: '图像与视频', en: 'Image and video' } },
    },
    labels: {
      ondevice: { title: { zh: '端侧推理', en: 'On-device inference' } },
      diffusion: { title: { zh: '扩散模型', en: 'Diffusion models' } },
      sd: { title: 'Stable Diffusion' },
    },
    sortKeys: {},
  },
  plugins: [
    {
      name: pkg.name,
      title: { zh: '手机本地生图', en: 'On-device image generation' },
      description: {
        zh: '在手机 CPU 上跑扩散模型出图，不需要联网、不经过外部 app。带尺寸/模型/提示词调整面板和模型管理。',
        en: 'Generate images with a local diffusion model on the phone CPU, offline and without any external app. Ships a settings panel and model manager.',
      },
      icon,
      author: repoUrl.split('/')[3],
      homepage: repoUrl + '#readme',
      repository: { url: repoUrl },
      metadata: {
        category: 'vision',
        keywords: ['stable-diffusion', 'diffusion', 'on-device', 'image-generation'],
        labels: ['ondevice', 'diffusion', 'sd'],
        sortKeys: {},
      },
      versions: [
        {
          version: pkg.version,
          publishTimestamp,
          source: { type: 'git', url: repoUrl, commit },
          engines: { dsh: '>=0.2.1-rc.1 <0.3.0' },
        },
      ],
    },
  ],
}

const outDir = join(here, 'market')
mkdirSync(outDir, { recursive: true })
const outFile = join(outDir, 'index.json')
writeFileSync(outFile, JSON.stringify(index, null, 2) + '\n')
console.log('已生成 ' + outFile)
console.log('  plugin : ' + pkg.name + '@' + pkg.version)
console.log('  commit : ' + commit)
console.log('  索引URL: ' + repoUrl.replace('https://github.com/', 'https://') + '')
console.log('')
console.log('GitHub Pages 地址将是：')
const [user, repo] = repoUrl.split('/').slice(3)
console.log('  https://' + user.toLowerCase() + '.github.io/' + repo + '/index.json')
