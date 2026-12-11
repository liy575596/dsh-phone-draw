/**
 * dsh-phone-draw —— 调整页面 + 模型管理页（浏览器侧）
 *
 * 注册到 Plugins 设置页的 `plugins.item` 槽位，提供：
 *   · 图片尺寸（含 512/768/1024 预设）
 *   · 模型更换（主模型 + TAESD 解码器两个下拉）
 *   · 提示词（默认正向 / 反向）
 *   · 采样参数（步数 / CFG / 采样器 / 线程）
 *   · 模型管理（导入 / 删除）
 *
 * 配置读写走 host 侧路由，存 /root/.dsh/phone-draw-settings.json。
 */
window.__ModuleLoader__.load({
  id: 'dsh-phone-draw',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useCallback, useRef } = React

    const T = {
      title: '手机本地生图',
      desc: '在手机上用本地扩散模型出图。这里改的参数会成为 draw_image 工具的默认值。',
      sectionSize: '图片尺寸',
      width: '宽', height: '高',
      sizeHint: '取整到 8 的倍数。512 起步最稳，1024 明显变慢。',
      sectionModel: '本地生图模型',
      model: '主模型',
      taesd: 'TAESD 解码器',
      taesdHint: '轻量解码器，VAE 解码从 31 秒降到 3 秒。选「不使用」会退回完整 VAE。',
      taesdNone: '不使用（完整 VAE，慢）',
      sectionPrompt: '提示词',
      prompt: '默认提示词',
      negative: '默认反向提示词',
      promptHint: 'draw_image 不带 prompt 时用这段。英文标签式最稳。',
      sectionFine: '采样参数',
      steps: '步数', cfg: 'CFG', sampler: '采样器', threads: 'CPU 线程',
      sectionModels: '模型管理',
      modelListHint: '这里的文件来自 /opt/phone-draw/models。删除正在使用的模型会被拒绝。',
      empty: '模型目录是空的',
      kindMain: '主模型', kindTae: '解码器',
      importTitle: '导入模型',
      builtinTitle: '内置下载（点一下直接装）',
      builtinHint: '地址都走 hf-mirror，已逐个验证可用。装完自动出现在上面的列表里。',
      installed: '已装',
      dl: '下载',
      customTitle: '或者自定义地址',
      importUrl: '模型下载地址（http/https）',
      importUrlHint: '支持 .safetensors / .gguf / .ckpt / .pt。推荐从 hf-mirror.com 拿直链。',
      importBtn: '开始导入',
      importing: '导入中',
      importDone: '导入完成',
      importFail: '导入失败',
      del: '删除',
      delConfirm: '确定删除',
      cancel: '取消',
      save: '保存', saving: '保存中…', saved: '已保存', failed: '保存失败',
      reset: '恢复默认',
      engineOk: '引擎就绪', engineMissing: '引擎或模型缺失',
      loadFailed: '读取设置失败',
      engineTitle: '推理引擎',
      engineReady: '引擎就绪',
      engineNotBootstrapped: '引擎还没就位（插件包里有，重启 dsh-go 会自动展开）',
      engineMissing: '引擎缺失，需要从 URL 安装',
      engineUrl: '引擎下载地址（http/https）',
      engineUrlHint: '指向一个 aarch64 的 sd-cli 二进制，下完自动 chmod 755。通常在插件包 bin/sd-cli 里自带，这一步只在包内没带时用得到。',
      engineInstall: '安装引擎',
      engineInstalling: '安装中',
    }

    const S = {
      wrap: { padding: '16px 0', maxWidth: 680, color: 'var(--dsh-text-primary, inherit)' },
      h: { fontSize: 15, fontWeight: 600, margin: '0 0 4px' },
      sub: { fontSize: 12, opacity: 0.62, margin: '0 0 16px', lineHeight: 1.6 },
      section: { marginTop: 20, paddingTop: 14, borderTop: '1px solid var(--dsh-border-subtle, rgba(128,128,128,.22))' },
      sectionTitle: { fontSize: 13, fontWeight: 600, margin: '0 0 10px' },
      row: { display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end', marginBottom: 10 },
      field: { display: 'flex', flexDirection: 'column', gap: 4, minWidth: 96, flex: '1 1 120px' },
      label: { fontSize: 12, opacity: 0.78 },
      hint: { fontSize: 11, opacity: 0.55, marginTop: 4, lineHeight: 1.5 },
      input: {
        padding: '7px 9px', fontSize: 13, borderRadius: 6, boxSizing: 'border-box', width: '100%',
        border: '1px solid var(--dsh-border-default, rgba(128,128,128,.35))',
        background: 'var(--dsh-surface-raised, rgba(128,128,128,.08))',
        color: 'inherit', outline: 'none',
      },
      textarea: {
        padding: '7px 9px', fontSize: 13, borderRadius: 6, boxSizing: 'border-box', width: '100%',
        minHeight: 58, resize: 'vertical', fontFamily: 'inherit', lineHeight: 1.5,
        border: '1px solid var(--dsh-border-default, rgba(128,128,128,.35))',
        background: 'var(--dsh-surface-raised, rgba(128,128,128,.08))',
        color: 'inherit', outline: 'none',
      },
      actions: { display: 'flex', gap: 8, alignItems: 'center', marginTop: 18, flexWrap: 'wrap' },
      btn: {
        padding: '7px 16px', fontSize: 13, borderRadius: 6, cursor: 'pointer', fontWeight: 500,
        border: '1px solid transparent', background: 'var(--dsh-accent, #3b82f6)', color: '#fff',
      },
      btnGhost: {
        padding: '7px 14px', fontSize: 13, borderRadius: 6, cursor: 'pointer',
        border: '1px solid var(--dsh-border-default, rgba(128,128,128,.35))',
        background: 'transparent', color: 'inherit',
      },
      btnDanger: {
        padding: '4px 10px', fontSize: 12, borderRadius: 5, cursor: 'pointer',
        border: '1px solid rgba(239,68,68,.5)', background: 'transparent', color: '#ef4444',
      },
      chip: {
        padding: '4px 10px', fontSize: 12, borderRadius: 12, cursor: 'pointer',
        border: '1px solid var(--dsh-border-default, rgba(128,128,128,.35))',
        background: 'transparent', color: 'inherit',
      },
      status: { fontSize: 12, opacity: 0.7 },
      toast: {
        display: 'inline-flex', alignItems: 'center', gap: 6, padding: '5px 12px', borderRadius: 6,
        fontSize: 12, marginLeft: 4,
      },
      bad: { fontSize: 12, color: '#ef4444', marginTop: 6 },
      list: { display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 12 },
      item: {
        display: 'flex', alignItems: 'center', gap: 10, padding: '8px 10px', borderRadius: 6,
        border: '1px solid var(--dsh-border-subtle, rgba(128,128,128,.22))',
        background: 'var(--dsh-surface-raised, rgba(128,128,128,.06))',
      },
      itemName: { flex: 1, fontSize: 12.5, wordBreak: 'break-all' },
      tag: { fontSize: 10, padding: '1px 6px', borderRadius: 4, background: 'rgba(59,130,246,.16)', color: '#3b82f6' },
      tagTae: { fontSize: 10, padding: '1px 6px', borderRadius: 4, background: 'rgba(16,185,129,.16)', color: '#10b981' },
      bar: { height: 4, borderRadius: 2, background: 'rgba(128,128,128,.25)', overflow: 'hidden', marginTop: 6 },
      barFill: { height: '100%', background: '#3b82f6', transition: 'width .2s' },
    }

    function Field({ label, hint, children }) {
      return h('div', { style: S.field },
        h('span', { style: S.label }, label),
        children,
        hint ? h('span', { style: S.hint }, hint) : null,
      )
    }

    function NumInput({ value, onChange, min, max, step }) {
      return h('input', {
        style: S.input, type: 'number', value: value ?? '', min, max, step,
        onChange: (e) => onChange(e.target.value),
      })
    }

    /** 引擎状态条：就绪 / 待自举 / 缺失。缺失时可从 URL 安装。 */
    function EngineSection({ engine, notify, reload }) {
      const [url, setUrl] = useState('')
      const [task, setTask] = useState(null)
      const [busy, setBusy] = useState(false)
      const timer = useRef(null)

      const poll = useCallback(async (id) => {
        try {
          const r = await fetch('/phone-draw/models/task?id=' + encodeURIComponent(id))
          const j = await r.json()
          if (!j.ok) return
          setTask(j.task)
          if (j.task.status !== 'running') {
            if (timer.current) { clearInterval(timer.current); timer.current = null }
            if (j.task.status === 'done') { notify('引擎安装完成'); reload() }
            else notify('引擎安装失败：' + (j.task.error || '未知错误'), true)
          }
        } catch { /* 忽略抖动 */ }
      }, [notify, reload])

      const install = useCallback(async () => {
        if (!url.trim()) return
        setBusy(true)
        try {
          const r = await fetch('/phone-draw/engine/install', {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ url: url.trim() }),
          })
          const j = await r.json()
          if (!r.ok || j.ok === false) throw new Error(j.error || ('HTTP ' + r.status))
          setTask(j.task); setUrl('')
          if (timer.current) clearInterval(timer.current)
          timer.current = setInterval(() => poll(j.task.id), 600)
        } catch (e) { notify('引擎安装失败：' + e.message, true) }
        finally { setBusy(false) }
      }, [url, poll, notify])

      useEffect(() => () => { if (timer.current) clearInterval(timer.current) }, [])

      const ok = !!engine?.binExists
      const bundled = !!engine?.bundled
      const pct = task && task.total ? Math.min(100, (task.received / task.total) * 100) : 0

      // 就绪时只显示一行绿字，不占版面
      if (ok) {
        return h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 } },
          h('span', { style: { fontSize: 12, color: '#10b981' } }, '● ' + T.engineReady),
          h('span', { style: { fontSize: 11, opacity: 0.5 } }, engine?.root || ''))
      }

      return h('div', {
        style: {
          marginBottom: 16, padding: '12px 14px', borderRadius: 8,
          border: '1px solid rgba(239,68,68,.35)', background: 'rgba(239,68,68,.06)',
        },
      },
        h('div', { style: { fontSize: 13, fontWeight: 600, marginBottom: 6 } }, T.engineTitle),
        h('div', { style: { fontSize: 12, color: '#ef4444', lineHeight: 1.6 } },
          bundled ? T.engineNotBootstrapped : T.engineMissing),
        bundled ? null : h('div', { style: { marginTop: 10 } },
          h('div', { style: { fontSize: 12, opacity: 0.78, marginBottom: 4 } }, T.engineUrl),
          h('input', {
            style: S.input, type: 'url', value: url,
            placeholder: 'https://example.com/sd-cli-aarch64',
            onChange: (e) => setUrl(e.target.value),
          }),
          h('div', { style: { ...S.hint, marginTop: 4 } }, T.engineUrlHint),
          h('div', { style: { ...S.actions, marginTop: 10 } },
            h('button', {
              style: { ...S.btn, opacity: busy || !url.trim() ? 0.55 : 1 },
              disabled: busy || !url.trim(), onClick: install,
            }, busy ? T.engineInstalling : T.engineInstall)),
          task ? h('div', { style: { marginTop: 8 } },
            h('div', { style: S.status }, fmtSize(task.received) + (task.total ? ' / ' + fmtSize(task.total) : '')),
            h('div', { style: S.bar }, h('div', { style: { ...S.barFill, width: pct + '%' } }))) : null,
        ),
      )
    }

    function fmtSize(n) {
      if (!n) return '—'
      if (n > 1e9) return (n / 1e9).toFixed(2) + ' GB'
      if (n > 1e6) return (n / 1e6).toFixed(1) + ' MB'
      return Math.round(n / 1024) + ' KB'
    }

    // ---------------- 模型管理子组件 ----------------
    function ModelManager({ models, catalog, engineBinOk, reload, notify }) {
      const [url, setUrl] = useState('')
      const [task, setTask] = useState(null)
      const [pendingDel, setPendingDel] = useState('')
      const [busy, setBusy] = useState(false)
      const timer = useRef(null)

      const poll = useCallback(async (id) => {
        try {
          const r = await fetch('/phone-draw/models/task?id=' + encodeURIComponent(id))
          const j = await r.json()
          if (!j.ok) return
          setTask(j.task)
          if (j.task.status !== 'running') {
            if (timer.current) { clearInterval(timer.current); timer.current = null }
            if (j.task.status === 'done') { notify(T.importDone + '：' + j.task.name); reload() }
            else notify(T.importFail + '：' + (j.task.error || '未知错误'), true)
          }
        } catch { /* 网络抖动忽略，下次再轮询 */ }
      }, [reload, notify])

      const startImportUrl = useCallback(async (rawUrl, filename) => {
        const target = String(rawUrl || '').trim()
        if (!target) return
        setBusy(true)
        try {
          const body = { url: target }
          if (filename) body.filename = filename
          const r = await fetch('/phone-draw/models/import', {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body),
          })
          const j = await r.json()
          if (!r.ok || j.ok === false) throw new Error(j.error || ('HTTP ' + r.status))
          setTask(j.task); setUrl('')
          if (timer.current) clearInterval(timer.current)
          timer.current = setInterval(() => poll(j.task.id), 800)
        } catch (e) {
          notify(T.importFail + '：' + e.message, true)
        } finally { setBusy(false) }
      }, [poll, notify])

      const startImport = useCallback(() => startImportUrl(url), [startImportUrl, url])

      useEffect(() => () => { if (timer.current) clearInterval(timer.current) }, [])

      const doDelete = useCallback(async (name) => {
        try {
          const r = await fetch('/phone-draw/models/delete', {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ name }),
          })
          const j = await r.json()
          if (!r.ok || j.ok === false) throw new Error(j.error || ('HTTP ' + r.status))
          notify('已删除 ' + name); setPendingDel(''); reload()
        } catch (e) { notify('删除失败：' + e.message, true) }
      }, [reload, notify])

      const pct = task && task.total ? Math.min(100, (task.received / task.total) * 100) : 0

      return h('div', { style: S.section },
        h('h4', { style: S.sectionTitle }, T.sectionModels),

        models.length === 0
          ? h('div', { style: S.hint }, T.empty)
          : h('div', { style: S.list }, models.map((m) =>
              h('div', { key: m.name, style: S.item },
                h('span', { style: m.kind === 'decoder' ? S.tagTae : S.tag },
                  m.kind === 'decoder' ? T.kindTae : T.kindMain),
                h('span', { style: S.itemName }, m.name),
                h('span', { style: { ...S.status, whiteSpace: 'nowrap' } }, fmtSize(m.size)),
                pendingDel === m.name
                  ? h(React.Fragment, null,
                      h('button', { style: S.btnDanger, onClick: () => doDelete(m.name) }, T.delConfirm),
                      h('button', { style: S.btnGhost, onClick: () => setPendingDel('') }, T.cancel))
                  : h('button', { style: S.btnDanger, onClick: () => setPendingDel(m.name) }, T.del),
              ))),
        h('span', { style: S.hint }, T.modelListHint),

        // 内置下载
        h('div', { style: { ...S.section, marginTop: 14, paddingTop: 12 } },
          h('h4', { style: S.sectionTitle }, T.builtinTitle),
          h('span', { style: S.hint }, T.builtinHint),
          h('div', { style: { ...S.list, marginTop: 8 } }, (catalog || []).map((c) => {
            const have = models.some((m) => m.name === c.file)
            return h('div', { key: c.id, style: S.item },
              h('span', { style: c.kind === 'decoder' ? S.tagTae : S.tag },
                c.kind === 'decoder' ? T.kindTae : T.kindMain),
              h('div', { style: { flex: 1, minWidth: 0 } },
                h('div', { style: { fontSize: 12.5 } }, c.name),
                h('div', { style: { ...S.hint, marginTop: 2 } },
                  (c.note || '') + ' · ' + fmtSize(c.size)),
              ),
              have
                ? h('span', { style: { ...S.status, color: '#10b981', whiteSpace: 'nowrap' } }, '✓ ' + T.installed)
                : h('button', {
                    style: { ...S.btnGhost, whiteSpace: 'nowrap', fontSize: 12 },
                    onClick: () => startImportUrl(c.url, c.file),
                  }, T.dl),
            )
          })),
        ),

        // 自定义地址
        h('div', { style: { ...S.section, marginTop: 14, paddingTop: 12 } },
          h('h4', { style: S.sectionTitle }, T.customTitle),
          h('div', { style: S.field },
            h('span', { style: S.label }, T.importUrl),
            h('input', {
              style: S.input, type: 'url', value: url, placeholder: 'https://hf-mirror.com/.../model.safetensors',
              onChange: (e) => setUrl(e.target.value),
            }),
          ),
          h('span', { style: S.hint }, T.importUrlHint),
          h('div', { style: { ...S.actions, marginTop: 10 } },
            h('button', {
              style: { ...S.btn, opacity: busy || !url.trim() ? 0.55 : 1 },
              disabled: busy || !url.trim(), onClick: startImport,
            }, busy ? T.importing : T.importBtn),
          ),
          task ? h('div', { style: { marginTop: 10 } },
            h('div', { style: S.status },
              T.importing + ' ' + task.name + '  ' + fmtSize(task.received) +
              (task.total ? ' / ' + fmtSize(task.total) : '') +
              (task.status === 'done' ? '  ✓' : task.status === 'failed' ? '  ✗ ' + task.error : '')),
            h('div', { style: S.bar }, h('div', { style: { ...S.barFill, width: pct + '%' } })),
          ) : null,
        ),
      )
    }

    // ---------------- 主面板 ----------------
    function PhoneDrawSettings(props) {
      const [state, setState] = useState(null)
      const [draft, setDraft] = useState({})
      const [saving, setSaving] = useState(false)
      const [toast, setToast] = useState({ text: '', bad: false })
      const [error, setError] = useState('')
      const toastTimer = useRef(null)

      const notify = useCallback((text, bad) => {
        setToast({ text, bad: !!bad })
        if (toastTimer.current) clearTimeout(toastTimer.current)
        toastTimer.current = setTimeout(() => setToast({ text: '', bad: false }), 4000)
      }, [])

      const load = useCallback(async () => {
        try {
          const r = await fetch('/phone-draw/settings', { headers: { accept: 'application/json' } })
          if (!r.ok) throw new Error('HTTP ' + r.status)
          const j = await r.json()
          setState(j)
          setDraft((d) => (Object.keys(d).length ? d : (j.settings || {})))
          setError('')
        } catch (e) { setError(T.loadFailed + '：' + e.message) }
      }, [])

      useEffect(() => { load() }, [load])
      useEffect(() => () => { if (toastTimer.current) clearTimeout(toastTimer.current) }, [])

      const set = (k) => (v) => setDraft((d) => ({ ...d, [k]: v }))

      const save = useCallback(async () => {
        setSaving(true)
        try {
          const r = await fetch('/phone-draw/settings', {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify(draft),
          })
          const j = await r.json().catch(() => ({}))
          if (!r.ok || j.ok === false) throw new Error(j.error || ('HTTP ' + r.status))
          setState((s) => (s ? { ...s, settings: j.settings } : s))
          setDraft(j.settings)
          notify(T.saved)
        } catch (e) { notify(T.failed + '：' + e.message, true) }
        finally { setSaving(false) }
      }, [draft, notify])

      if (props && props.view === 'summary') return T.desc
      if (error) return h('div', { style: S.wrap }, h('div', { style: S.bad }, error))
      if (!state) return h('div', { style: S.wrap }, h('span', { style: S.sub }, '加载中…'))

      const all = state.models || []
      const mains = all.filter((m) => m.kind === 'checkpoint')
      const decoders = all.filter((m) => m.kind === 'decoder')
      const engine = state.engine || {}
      const curModel = draft.model || state.settings?.model || ''
      const curTae = draft.taesd ?? state.settings?.taesd ?? ''

      return h('div', { style: S.wrap },
        h('h3', { style: S.h }, T.title),
        h('p', { style: S.sub }, T.desc),
        h(EngineSection, { engine, notify, reload: load }),

        // ---- 尺寸 ----
        h('div', { style: { ...S.section, marginTop: 0, borderTop: 'none', paddingTop: 0 } },
          h('h4', { style: S.sectionTitle }, T.sectionSize),
          h('div', { style: S.row },
            h(Field, { label: T.width }, h(NumInput, { value: draft.width, onChange: set('width'), min: 128, max: 1024, step: 8 })),
            h(Field, { label: T.height }, h(NumInput, { value: draft.height, onChange: set('height'), min: 128, max: 1024, step: 8 })),
          ),
          h('div', { style: { display: 'flex', gap: 6, marginBottom: 8 } },
            [512, 640, 768, 1024].map((n) =>
              h('button', {
                key: n, style: S.chip,
                onClick: () => setDraft((d) => ({ ...d, width: n, height: n })),
              }, n + '×' + n)),
          ),
          h('span', { style: S.hint }, T.sizeHint),
        ),

        // ---- 模型 ----
        h('div', { style: S.section },
          h('h4', { style: S.sectionTitle }, T.sectionModel),
          h('div', { style: S.row },
            h(Field, { label: T.model },
              mains.length
                ? h('select', {
                    style: S.input, value: mains.some((m) => m.path === curModel) ? curModel : (mains[0]?.path || ''),
                    onChange: (e) => set('model')(e.target.value),
                  }, mains.map((m) => h('option', { key: m.path, value: m.path }, m.name + '  (' + fmtSize(m.size) + ')')))
                : h('span', { style: S.hint }, T.empty),
            ),
            h(Field, { label: T.taesd },
              h('select', {
                style: S.input, value: decoders.some((m) => m.path === curTae) ? curTae : '',
                onChange: (e) => set('taesd')(e.target.value || null),
              },
                h('option', { value: '' }, T.taesdNone),
                decoders.map((m) => h('option', { key: m.path, value: m.path }, m.name + '  (' + fmtSize(m.size) + ')'))),
            ),
          ),
          h('span', { style: S.hint }, T.taesdHint),
          !engine.modelExists ? h('div', { style: S.bad }, '所选主模型文件不存在') : null,
        ),

        // ---- 提示词 ----
        h('div', { style: S.section },
          h('h4', { style: S.sectionTitle }, T.sectionPrompt),
          h('div', { style: S.row },
            h(Field, { label: T.prompt },
              h('textarea', { style: S.textarea, value: draft.prompt ?? '', onChange: (e) => set('prompt')(e.target.value) })),
          ),
          h('span', { style: S.hint }, T.promptHint),
          h('div', { style: { ...S.row, marginTop: 10 } },
            h(Field, { label: T.negative },
              h('textarea', { style: S.textarea, value: draft.negative ?? '', onChange: (e) => set('negative')(e.target.value) })),
          ),
        ),

        // ---- 采样 ----
        h('div', { style: S.section },
          h('h4', { style: S.sectionTitle }, T.sectionFine),
          h('div', { style: S.row },
            h(Field, { label: T.steps }, h(NumInput, { value: draft.steps, onChange: set('steps'), min: 1, max: 60, step: 1 })),
            h(Field, { label: T.cfg }, h(NumInput, { value: draft.cfg, onChange: set('cfg'), min: 0.1, max: 20, step: 0.5 })),
            h(Field, { label: T.sampler },
              h('select', { style: S.input, value: draft.sampler || 'euler_a', onChange: (e) => set('sampler')(e.target.value) },
                ['euler_a', 'lcm', 'euler', 'heun', 'dpm++2m', 'dpm2'].map((s) => h('option', { key: s, value: s }, s)))),
            h(Field, { label: T.threads }, h(NumInput, { value: draft.threads, onChange: set('threads'), min: 1, max: 16, step: 1 })),
          ),
        ),

        // ---- 模型管理 ----
        h(ModelManager, { models: all, catalog: state.catalog, engineBinOk: engine.binExists, reload: load, notify }),

        // ---- 操作 ----
        h('div', { style: S.actions },
          h('button', { style: { ...S.btn, opacity: saving ? 0.6 : 1 }, disabled: saving, onClick: save },
            saving ? T.saving : T.save),
          h('button', {
            style: S.btnGhost,
            onClick: () => { setDraft(state.defaults || {}); notify('已填入默认值，记得点保存') },
          }, T.reset),
          toast.text
            ? h('span', {
                style: {
                  ...S.toast,
                  background: toast.bad ? 'rgba(239,68,68,.14)' : 'rgba(16,185,129,.14)',
                  color: toast.bad ? '#ef4444' : '#10b981',
                },
              }, toast.text)
            : null,
          h('span', { style: S.status }, engine.binExists ? '· ' + T.engineOk : '· ' + T.engineMissing),
        ),
      )
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('plugins.item', () => ctx.slots.register({
          name: 'plugins.item',
          id: 'phone-draw',
          order: 40,
          label: () => T.title,
        }, PhoneDrawSettings))
      },
    }
  },
})
