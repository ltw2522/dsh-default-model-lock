/**
 * @ltw2522/dsh-default-model-lock — Client 半边（手写 lazy-CJS 模块，无构建步骤）。
 *
 * 由宿主 ModuleLoader 加载后调用 window.__ModuleLoader__.load 注册模块：
 *   id      = '@ltw2522/dsh-default-model-lock'（与 package.json 包名一致，宿主按包名派发卡片）
 *   factory = (require) => module.exports，其中 exports.apply 里向 slots 注册
 *             'plugins.bundle.config' 插槽的卡片组件；插件详情页会把它渲染在页面里。
 *
 * 数据全部走 Host 注册的同源路由：
 *   GET  /default-model-lock/api/state  → { ok, lock:{provider,model}, providers:[{id,name,models,error?}], warnings }
 *   POST /default-model-lock/api/lock   → { ok, changed, lock, warning? }
 * 卡片本身不保存任何配置；保存成功后宿主会以新 config 重新应用 Host 半边。
 */
window.__ModuleLoader__.load({
  id: '@ltw2522/dsh-default-model-lock',
  factory: (require) => {
    const module = { exports: {} }
    const exports = module.exports
    const React = require('react')
    const h = React.createElement

    /** 与 package.json 的 name 保持一致：宿主按它把卡片匹配到本插件的详情页。 */
    const PACKAGE_NAME = '@ltw2522/dsh-default-model-lock'
    /** 与 Host index.js 的 API_PREFIX 保持一致。 */
    const API = '/default-model-lock/api'

    /** 界面文案：按文档语言在 zh / en 之间二选一，不依赖宿主 i18n 内部实现。 */
    const TEXT = {
      zh: {
        title: '默认模型锁定',
        intro: '锁定 DSH 的全局默认模型。在会话里通过 /model 或输入框菜单临时切换只影响该会话；新建会话始终使用这里选定的模型。',
        providerLabel: '模型提供方',
        modelLabel: '默认模型',
        lockedLabel: '当前锁定',
        save: '保存并应用',
        saving: '保存中…',
        saved: '已保存，新会话将使用所选模型',
        savedWarning: '已保存，但有提示：',
        sameAsLock: '所选与当前锁定一致',
        loading: '正在读取可用模型…',
        loadFailed: '读取模型目录失败：',
        retry: '重试',
        noProviders: '当前没有已注册的模型提供方，请先在「模型」设置里配置。',
        noModels: '该提供方下没有可用模型',
        unlisted: '（当前锁定值，未出现在目录中）',
        saveFailed: '保存失败：',
        warnings: '部分目录不可用：',
        previous: '已保存的新锁定',
        currentBadge: '当前',
      },
      en: {
        title: 'Default model lock',
        intro: 'Locks the global default model for DSH. Temporarily switching via /model or the composer menu affects only that session; new sessions always use the model chosen here.',
        providerLabel: 'Provider',
        modelLabel: 'Default model',
        lockedLabel: 'Currently locked',
        save: 'Save and apply',
        saving: 'Saving…',
        saved: 'Saved. New sessions will use the selected model.',
        savedWarning: 'Saved with a note: ',
        sameAsLock: 'Selection matches the current lock',
        loading: 'Loading available models…',
        loadFailed: 'Failed to load the model catalog: ',
        retry: 'Retry',
        noProviders: 'No model provider is registered yet. Configure one under Models first.',
        noModels: 'This provider exposes no models.',
        unlisted: ' (current lock, not listed in catalog)',
        saveFailed: 'Save failed: ',
        warnings: 'Some catalogs are unavailable: ',
        previous: 'Saved lock',
        currentBadge: 'current',
      },
    }

    /** 根据文档语言选文案；en 以外一律按中文界面处理，zh-CN / zh-Hans 都命中。 */
    function pickText() {
      const lang = (typeof document !== 'undefined' && document.documentElement && document.documentElement.lang)
        || (typeof navigator !== 'undefined' && navigator.language) || ''
      return /^zh/i.test(lang) ? TEXT.zh : TEXT.en
    }

    /** 样式集中定义：优先使用 DSH 主题变量，取不到时退回透明/系统色，浅色深色主题都能读。 */
    const S = {
      card: {
        display: 'flex',
        flexDirection: 'column',
        gap: '14px',
        padding: '16px 18px',
        borderRadius: 'var(--dsw-radius-md, 10px)',
        background: 'var(--dsw-alias-settings-card-fill, transparent)',
        boxShadow: 'inset 0 0 0 var(--dsh-hairline-width, 0.5px) var(--dsw-alias-settings-card-stroke, rgba(128,128,128,.28))',
        color: 'var(--dsw-alias-label-primary, inherit)',
        font: 'inherit',
      },
      head: { display: 'flex', flexDirection: 'column', gap: '4px' },
      title: { fontSize: '14px', fontWeight: 600, lineHeight: 1.4 },
      intro: { fontSize: '13px', lineHeight: 1.55, color: 'var(--dsw-alias-label-secondary, inherit)' },
      form: { display: 'flex', flexDirection: 'column', gap: '10px' },
      row: { display: 'grid', gridTemplateColumns: '112px minmax(0, 1fr)', alignItems: 'center', columnGap: '12px', rowGap: '4px' },
      label: { fontSize: '13px', color: 'var(--dsw-alias-label-secondary, inherit)' },
      control: { display: 'flex', flexDirection: 'column', gap: '4px', minWidth: 0 },
      select: {
        width: '100%',
        height: '32px',
        padding: '0 28px 0 10px',
        fontSize: '13px',
        lineHeight: '30px',
        font: 'inherit',
        color: 'var(--dsw-alias-label-primary, inherit)',
        background: 'var(--dsw-alias-bg-layer-1, transparent)',
        borderRadius: 'var(--dsw-radius-sm, 6px)',
        boxShadow: 'inset 0 0 0 var(--dsh-hairline-width, 0.5px) var(--dsw-alias-border-l3, rgba(128,128,128,.45))',
        border: 'none',
        outline: 'none',
        cursor: 'pointer',
        appearance: 'auto',
      },
      hint: { fontSize: '12px', lineHeight: 1.5, color: 'var(--dsw-alias-label-tertiary, inherit)', wordBreak: 'break-word' },
      err: { fontSize: '12px', lineHeight: 1.5, color: 'var(--dsw-alias-state-error-primary, #d4380d)', wordBreak: 'break-word' },
      ok: { fontSize: '12px', lineHeight: 1.5, color: 'var(--dsw-alias-state-success-primary, #389e0d)', wordBreak: 'break-word' },
      footer: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '10px', marginTop: '2px' },
      save: {
        border: '1px solid transparent',
        borderRadius: 'var(--dsw-radius-md, 8px)',
        padding: '5px 14px',
        font: 'inherit',
        fontSize: '13px',
        lineHeight: 1.5,
        height: '32px',
        background: 'var(--dsw-alias-button-primary-fill, var(--dsw-alias-label-primary, #2f6fed))',
        color: 'var(--dsw-alias-label-primary-foreground, var(--dsw-alias-bg-layer-3, #fff))',
        cursor: 'pointer',
        whiteSpace: 'nowrap',
      },
      saveDisabled: {
        border: '1px solid transparent',
        borderRadius: 'var(--dsw-radius-md, 8px)',
        padding: '5px 14px',
        font: 'inherit',
        fontSize: '13px',
        lineHeight: 1.5,
        height: '32px',
        background: 'var(--dsw-alias-button-primary-fill, var(--dsw-alias-label-primary, #2f6fed))',
        color: 'var(--dsw-alias-label-primary-foreground, var(--dsw-alias-bg-layer-3, #fff))',
        opacity: 0.4,
        cursor: 'not-allowed',
        whiteSpace: 'nowrap',
      },
      linkBtn: {
        border: 'none',
        padding: 0,
        background: 'transparent',
        font: 'inherit',
        fontSize: '12px',
        color: 'var(--dsw-alias-label-primary, inherit)',
        textDecoration: 'underline',
        cursor: 'pointer',
      },
      badge: {
        display: 'inline-block',
        marginLeft: '6px',
        padding: '0 6px',
        borderRadius: '999px',
        fontSize: '11px',
        lineHeight: '18px',
        background: 'var(--dsw-alias-interactive-bg-hover, rgba(128,128,128,.16))',
        color: 'var(--dsw-alias-label-secondary, inherit)',
      },
    }

    /** 统一的 fetch-JSON：非 2xx 或 {ok:false} 都转成带可读消息的 Error。 */
    async function requestJson(url, init) {
      const response = await fetch(url, Object.assign({ credentials: 'same-origin', headers: { accept: 'application/json' } }, init || {}))
      let body = {}
      try {
        body = await response.json()
      } catch {
        body = {}
      }
      if (!response.ok || !body || body.ok !== true) {
        const detail = body && typeof body.error === 'string' && body.error.length > 0 ? body.error : `HTTP ${response.status}`
        throw new Error(detail)
      }
      return body
    }

    /** 把任意异常转成短文本，供界面直接显示。 */
    function messageOf(error) {
      return String((error && error.message) || error)
    }

    /**
     * 插件详情页渲染的配置卡片：
     *   锁定值由 Host 决定（state.lock）；两个下拉框保存的是「草稿选择」，点保存才提交。
     *   保存成功后把 lock 更新为服务端返回值并清除草稿差异。
     */
    function LockCard() {
      const T = pickText()
      const [status, setStatus] = React.useState('loading')
      const [error, setError] = React.useState('')
      const [catalog, setCatalog] = React.useState([])
      const [warnings, setWarnings] = React.useState([])
      const [lock, setLock] = React.useState(null)
      const [provider, setProvider] = React.useState('')
      const [model, setModel] = React.useState('')
      const [saving, setSaving] = React.useState(false)
      const [notice, setNotice] = React.useState(null)

      /** 读取 state 并重置草稿为当前锁定值；挂载时与点「重试」时调用。 */
      const load = React.useCallback(() => {
        setStatus('loading')
        setError('')
        setNotice(null)
        requestJson(`${API}/state`)
          .then((body) => {
            const list = Array.isArray(body.providers) ? body.providers : []
            const nextLock = body.lock
            setCatalog(list)
            setWarnings(Array.isArray(body.warnings) ? body.warnings : [])
            setLock(nextLock)
            setProvider(nextLock.provider)
            setModel(nextLock.model)
            setStatus('ready')
          })
          .catch((reason) => {
            setError(messageOf(reason))
            setStatus('error')
          })
      }, [])

      React.useEffect(() => {
        load()
      }, [load])

      // 提供方选项：目录中的全部提供方；若当前锁定值不在目录中，额外补一行保证下拉能显示它。
      const providerOptions = []
      for (const p of catalog) {
        providerOptions.push({ id: p.id, name: p.name || p.id })
      }
      if (lock && !providerOptions.some((p) => p.id === lock.provider)) {
        providerOptions.unshift({ id: lock.provider, name: `${lock.provider}${T.unlisted}` })
      }

      // 模型选项：仅当前所选提供方的模型；同理为未列出的锁定值补一行。
      const activeProvider = catalog.find((p) => p.id === provider)
      const modelOptions = []
      if (activeProvider) {
        for (const m of Array.isArray(activeProvider.models) ? activeProvider.models : []) {
          modelOptions.push({ id: m.id, name: m.name || m.id })
        }
      }
      if (lock && provider === lock.provider && !modelOptions.some((m) => m.id === lock.model)) {
        modelOptions.unshift({ id: lock.model, name: `${lock.model}${T.unlisted}` })
      }

      const dirty = lock !== null && (provider !== lock.provider || model !== lock.model)
      const canSave = status === 'ready' && dirty && !saving && provider.length > 0 && model.length > 0

      /** 切换提供方时把模型重置为该提供方下的第一个可选模型，避免保留不属于它的旧模型。 */
      const onProviderChange = (event) => {
        const next = event.target.value
        setProvider(next)
        setNotice(null)
        const found = catalog.find((p) => p.id === next)
        const first = found && Array.isArray(found.models) && found.models.length > 0 ? found.models[0].id : ''
        if (first) {
          setModel(first)
        } else if (lock && next === lock.provider) {
          setModel(lock.model)
        } else {
          setModel('')
        }
      }

      const onModelChange = (event) => {
        setModel(event.target.value)
        setNotice(null)
      }

      /** 提交草稿：成功后服务端返回最终锁定值；警告（原生同步失败等）以单独样式展示。 */
      const onSave = () => {
        if (!canSave) return
        setSaving(true)
        setNotice(null)
        requestJson(`${API}/lock`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify({ provider, model }),
        })
          .then((body) => {
            const nextLock = body.lock || { provider, model }
            setLock(nextLock)
            setProvider(nextLock.provider)
            setModel(nextLock.model)
            setSaving(false)
            if (typeof body.warning === 'string' && body.warning.length > 0) {
              setNotice({ kind: 'warn', text: `${T.savedWarning}${body.warning}` })
            } else {
              setNotice({ kind: 'ok', text: T.saved })
            }
          })
          .catch((reason) => {
            setSaving(false)
            setNotice({ kind: 'err', text: `${T.saveFailed}${messageOf(reason)}` })
          })
      }

      const children = []
      children.push(h('div', { key: 'head', style: S.head },
        h('div', { style: S.title }, T.title),
        h('div', { style: S.intro }, T.intro)))

      if (status === 'loading') {
        children.push(h('div', { key: 'loading', style: S.hint, role: 'status' }, T.loading))
      } else if (status === 'error') {
        children.push(h('div', { key: 'error', style: S.err, role: 'alert' },
          T.loadFailed + error,
          ' ',
          h('button', { type: 'button', style: S.linkBtn, onClick: load }, T.retry)))
      } else {
        if (lock) {
          children.push(h('div', { key: 'locked', style: S.hint },
            T === TEXT.zh
              ? `${T.lockedLabel}：${lock.provider} / ${lock.model}`
              : `${T.lockedLabel}: ${lock.provider} / ${lock.model}`))
        }
        if (catalog.length === 0) {
          children.push(h('div', { key: 'empty', style: S.hint, role: 'status' }, T.noProviders))
        } else {
          children.push(h('div', { key: 'form', style: S.form },
            h('div', { style: S.row },
              h('label', { htmlFor: 'dml-provider', style: S.label }, T.providerLabel),
              h('div', { style: S.control },
                h('select', {
                  id: 'dml-provider', style: S.select, value: provider, disabled: saving,
                  'aria-label': T.providerLabel, onChange: onProviderChange,
                }, providerOptions.map((p) => h('option', { key: p.id, value: p.id }, p.name))))),
            h('div', { style: S.row },
              h('label', { htmlFor: 'dml-model', style: S.label }, T.modelLabel),
              h('div', { style: S.control },
                h('select', {
                  id: 'dml-model', style: S.select, value: model, disabled: saving || modelOptions.length === 0,
                  'aria-label': T.modelLabel, onChange: onModelChange,
                }, modelOptions.length === 0
                  ? [h('option', { key: '__none__', value: '' }, T.noModels)]
                  : modelOptions.map((m) => h('option', { key: m.id, value: m.id }, m.name)))))))
        }
        children.push(h('div', { key: 'footer', style: S.footer },
          h('button', {
            type: 'button', style: canSave ? S.save : S.saveDisabled, disabled: !canSave, onClick: onSave,
            'data-default-model-lock-save': '1',
          }, saving ? T.saving : T.save),
          notice
            ? h('span', { style: notice.kind === 'ok' ? S.ok : S.err, role: 'status' }, notice.text)
            : (status === 'ready' && !dirty ? h('span', { style: S.hint }, T.sameAsLock) : null)))
        if (warnings.length > 0) {
          children.push(h('div', { key: 'warnings', style: S.hint }, T.warnings + warnings.join('；')))
        }
      }

      return h('section', { style: S.card, 'data-default-model-lock': 'card' }, children)
    }

    /** 导出标准 Cordis Client 模块：apply 中把卡片注册进插件详情页插槽。 */
    exports.apply = function apply(ctx) {
      ctx.inject(['slots'], (scope) => {
        scope.slots.inject('plugins.bundle.config', function* registerCard() {
          yield scope.slots.register({ name: 'plugins.bundle.config', key: PACKAGE_NAME }, LockCard)
        })
      })
    }
    exports.inject = []
    exports.LockCard = LockCard
    return module.exports
  },
})
