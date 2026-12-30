/**
 * @ltw2522/dsh-default-model-lock — Host 半边。
 *
 * DSH 原生行为：在任意会话里通过 /model 或输入框模型菜单切换模型时，
 * session-controller 会在后台调用 agentDefaultModel.saveSelection(selected)，
 * 把这个选择同时写成全局默认模型；下次新建会话就会沿用最后切换的模型。
 *
 * 本插件把全局默认锁定为配置中的模型：
 *   1. saveSelection：只放行与锁定值同 provider/model 的保存（允许改推理强度），
 *      其它模型的保存请求静默忽略并正常返回。
 *      会话内 agent.model.select(selected) 在调用 saveSelection 之前已经完成，
 *      所以临时切到别的模型只影响当前会话，不影响全局默认和新建会话。
 *   2. currentSelection：即使配置文件被外部改写，读取默认值时仍返回锁定模型。
 *   3. 插件加载时如果发现保存的默认已偏离，异步保存回锁定值。
 *   4. 插件卸载或停用时还原原方法，行为回到 DSH 原生。
 *
 * 1.1.0 起增加 Web 侧配置接口（Client 半边 client.js 在插件详情页渲染选择卡片）：
 *   GET  /default-model-lock/api/state  读取当前锁定值 + 枚举可用提供方/模型目录
 *   POST /default-model-lock/api/lock   校验后经核心 configEditor 把新锁定值写回 profile patch，
 *                                       并把原生 agent-default-model 的保存值同步到新模型。
 * 保存后 Loader 会以新 config 重新 apply 本插件，锁定立即生效且重启后仍然保持。
 */

export const name = 'default-model-lock'

/** 依赖核心默认模型服务；缺失时插件不激活，避免在无默认模型的部署里报错。 */
export const inject = ['agentDefaultModel']

/** 兜底锁定值：仅当配置中 provider/model 缺失或为空时才使用。 */
const FALLBACK_PIN = { provider: 'deepseek-account', model: 'deepseek-flash' }

/** Web 配置接口的路径前缀，Client 卡片按同一前缀访问。 */
const API_PREFIX = '/default-model-lock/api'

/** 读取请求体的上限：保存锁定值只需要两个短字符串，16 KB 足够并防止内存被撑大。 */
const MAX_BODY_BYTES = 16 * 1024

/** 枚举模型目录时单个提供方的等待上限（毫秒）：远程目录查询不能拖垮整张卡片。 */
const CATALOG_TIMEOUT_MS = 5000

/** 把配置里的 provider/model 规范成非空字符串；非法或缺失时回退默认值。 */
function readPin(config) {
  const pick = (value, fallback) => (typeof value === 'string' && value.trim().length > 0 ? value.trim() : fallback)
  return {
    provider: pick(config?.provider, FALLBACK_PIN.provider),
    model: pick(config?.model, FALLBACK_PIN.model),
  }
}

/** 统一的 JSON 响应：禁止缓存，UTF-8。 */
function sendJson(res, status, body) {
  if (res.writableEnded) return
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  res.end(JSON.stringify(body))
}

/** 给任意 Promise 加超时，超时后 reject；无论成功失败都清理定时器。 */
function withTimeout(promise, ms) {
  let timer
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`目录查询超时（${ms} ms）`)), ms)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

/**
 * 汇总当前已注册的提供方与其模型目录。
 * 单个提供方 listModels 抛错或超时只把它标成空目录并附 error，其余提供方照常返回。
 */
async function collectCatalog(ctx) {
  const llm = ctx.get('llm')
  if (!llm || typeof llm.listProviders !== 'function') {
    return { providers: [], warnings: ['模型目录服务 llm 当前不可用'] }
  }
  let registered
  try {
    registered = llm.listProviders()
  } catch (error) {
    return { providers: [], warnings: [`读取提供方列表失败：${String(error?.message ?? error)}`] }
  }
  const warnings = []
  const providers = await Promise.all((registered ?? []).map(async (info) => {
    const id = String(info?.id ?? info?.provider ?? '')
    const displayName = typeof info?.name === 'string' && info.name.length > 0 ? info.name : id
    if (id.length === 0) return null
    try {
      const models = await withTimeout(Promise.resolve(llm.listModels(id)), CATALOG_TIMEOUT_MS)
      return {
        id,
        name: displayName,
        models: (models ?? []).map((model) => ({
          id: String(model.id),
          name: typeof model.name === 'string' && model.name.length > 0 ? model.name : String(model.id),
        })),
      }
    } catch (error) {
      const reason = String(error?.message ?? error)
      warnings.push(`${displayName || id} 的模型目录不可用：${reason}`)
      return { id, name: displayName, models: [], error: reason }
    }
  }))
  return { providers: providers.filter(Boolean), warnings }
}

/** 读取并解析 JSON 请求体；超限抛 code='TOO_LARGE'，非法 JSON 抛 code='BAD_JSON'。 */
async function readJsonBody(req, limit) {
  const chunks = []
  let total = 0
  for await (const chunk of req) {
    const buffer = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk
    total += buffer.length
    if (total > limit) {
      const error = new Error('request body too large')
      error.code = 'TOO_LARGE'
      throw error
    }
    chunks.push(buffer)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    const error = new Error('invalid json')
    error.code = 'BAD_JSON'
    throw error
  }
}

export function apply(ctx, config) {
  const svc = ctx.agentDefaultModel
  // 当前锁定值放在可变闭包里：保存接口先更新它，再持久化；
  // 若 Loader 选择原地热更新而非重启插件，补丁里读到的也已经是新值。
  let pinned = readPin(config)

  /** 只比对 provider/model；推理强度仍随锁定模型的选择保存。 */
  const sameModel = (selection) => selection != null
    && selection.provider === pinned.provider
    && selection.model === pinned.model

  /**
   * 保存原实例上可能已有的自有属性描述符，卸载时按原样恢复；
   * 通常方法在原型上，此时描述符为 undefined，清理时直接 delete 实例覆盖。
   */
  const ownSave = Object.getOwnPropertyDescriptor(svc, 'saveSelection')
  const ownCurrent = Object.getOwnPropertyDescriptor(svc, 'currentSelection')
  const originalSave = svc.saveSelection.bind(svc)
  const originalCurrent = svc.currentSelection.bind(svc)

  // 写入：非锁定模型的选择直接接受并丢弃，仅更新当前会话；锁定模型正常持久化。
  svc.saveSelection = async (next) => {
    if (!sameModel(next)) return
    return originalSave(next)
  }

  // 读取：配置被外部改成别的模型时仍对外给出锁定默认，防止新会话跟随漂移。
  svc.currentSelection = () => {
    const current = originalCurrent()
    if (sameModel(current)) return current
    return { provider: pinned.provider, model: pinned.model }
  }

  // 注册清理：插件停用/卸载时恢复原方法，不留下永久补丁。
  ctx.effect(() => () => {
    if (ownSave === undefined) delete svc.saveSelection
    else Object.defineProperty(svc, 'saveSelection', ownSave)
    if (ownCurrent === undefined) delete svc.currentSelection
    else Object.defineProperty(svc, 'currentSelection', ownCurrent)
  })

  // 启动自愈：若保存的默认已被改成其它模型，异步写回锁定值。
  const current = originalCurrent()
  if (!sameModel(current)) {
    void originalSave({ provider: pinned.provider, model: pinned.model }).catch((error) => {
      const logger = ctx.logger ?? ctx.get?.('logger')
      logger?.warn?.(`default-model-lock: 恢复默认模型失败：${String(error)}`)
    })
  }

  // Web 配置接口：仅在宿主提供 webServer 时挂载；停用/卸载时 route 随 effect 一并释放。
  ctx.inject(['webServer'], (scope) => {
    /** GET /state：返回当前锁定值与可选的提供方/模型目录，供插件详情页的卡片渲染下拉框。 */
    const onState = async (req, res) => {
      if (req.method !== 'GET') {
        sendJson(res, 405, { ok: false, error: '仅支持 GET' })
        return
      }
      try {
        const { providers, warnings } = await collectCatalog(scope)
        sendJson(res, 200, { ok: true, lock: { provider: pinned.provider, model: pinned.model }, providers, warnings })
      } catch (error) {
        sendJson(res, 500, { ok: false, error: String(error?.message ?? error) })
      }
    }

    /** POST /lock：把新锁定值写进 profile patch，并同步原生默认模型服务的保存值。 */
    const onSave = async (req, res) => {
      if (req.method !== 'POST') {
        sendJson(res, 405, { ok: false, error: '仅支持 POST' })
        return
      }
      let payload
      try {
        payload = await readJsonBody(req, MAX_BODY_BYTES)
      } catch (error) {
        if (error?.code === 'TOO_LARGE') sendJson(res, 413, { ok: false, error: '请求体过大' })
        else sendJson(res, 400, { ok: false, error: '请求体不是合法 JSON' })
        return
      }
      const provider = typeof payload?.provider === 'string' ? payload.provider.trim() : ''
      const model = typeof payload?.model === 'string' ? payload.model.trim() : ''
      if (provider.length === 0 || model.length === 0) {
        sendJson(res, 400, { ok: false, error: 'provider 与 model 必须是非空字符串' })
        return
      }
      if (provider.length > 256 || model.length > 512) {
        sendJson(res, 400, { ok: false, error: 'provider 或 model 过长' })
        return
      }
      // 目标与当前锁定一致：幂等返回，不触发无意义的配置重写与插件重启。
      if (provider === pinned.provider && model === pinned.model) {
        sendJson(res, 200, { ok: true, changed: false, lock: { provider, model } })
        return
      }

      const entry = ctx.fiber?.entry
      const editor = ctx.get('configEditor')
      if (entry === undefined || editor === undefined) {
        sendJson(res, 503, { ok: false, error: '配置持久化服务 configEditor 当前不可用' })
        return
      }

      // 先更新内存锁，保证即便 Loader 原地热更新而不是重启插件，补丁也立即读到新值。
      const previous = { ...pinned }
      pinned = { provider, model }
      try {
        // 只写 provider/model 两个字段：写入 profile 的 cordis.patch.yml 覆盖层并触发 Loader 协调。
        await editor.edit(entry, () => ({ provider, model }))
      } catch (error) {
        pinned = previous
        sendJson(res, 500, { ok: false, error: `保存配置失败：${String(error?.message ?? error)}` })
        return
      }

      // 让原生 agent-default-model 的持久值跟上新锁定值；自愈逻辑也会异步做同一件事，
      // 这里显式确认一次，失败只作为 warning 返回（新会话已由 currentSelection 兜底使用新锁）。
      let warning
      try {
        const nativeCurrent = originalCurrent()
        if (nativeCurrent?.provider !== provider || nativeCurrent?.model !== model) {
          await originalSave({ provider, model })
        }
      } catch (error) {
        warning = `锁定已更新，但同步原生默认模型失败：${String(error?.message ?? error)}`
        ctx.logger?.warn?.(`default-model-lock: ${warning}`)
      }
      sendJson(res, 200, { ok: true, changed: true, lock: { provider, model }, ...(warning === undefined ? {} : { warning }) })
    }

    const routes = [
      { name: 'default-model-lock-state', kind: 'exact', path: `${API_PREFIX}/state`, handler: onState },
      { name: 'default-model-lock-save', kind: 'exact', path: `${API_PREFIX}/lock`, handler: onSave },
    ]
    for (const route of routes) {
      scope.effect(() => scope.webServer.register(route), `default-model-lock: ${route.name}`)
    }
  })
}
