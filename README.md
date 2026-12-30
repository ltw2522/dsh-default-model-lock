# 默认模型锁定（@ltw2522/dsh-default-model-lock）

把 DSH 的全局默认模型锁定为指定模型（默认 **DeepSeek-V4.1-Flash**，`deepseek-account/deepseek-flash`），解决在会话里临时切到别的模型后忘记切回、导致新会话一直沿用上次模型的问题。锁定目标可在插件详情页的设置卡片里直接更换，无需手改 YAML。

## 安装

```bash
dsh plugin add @ltw2522/dsh-default-model-lock@1.2.1
```

- 支持 DSH `0.4.x`（`engines.dsh: >=0.4.0-0 <0.5.0-0`）
- 旧版无作用域包 `dsh-default-model-lock` 对应 0.2–0.3，本版包名已统一为 `@ltw2522/dsh-default-model-lock`

## 为什么需要它

DSH 原生在会话内切换模型时，不只是修改当前会话，还会后台调用默认模型服务的 `saveSelection()`，把这次选择写成全局默认。本插件拦住这个同步：

- 会话内切换仍然生效（刷新页面后该会话显示所选模型），只是不再改写全局默认；
- 新建会话、重启后未记录模型的会话，始终读取锁定模型；
- 如果配置文件曾被外部改到别的模型，插件加载时写回锁定值，并在读取默认时兜底返回锁定模型。
- 停用或卸载本插件后恢复 DSH 原生行为。

## 在插件内更换默认模型（v1.1.0）

1. 打开 DSH 的「插件」页，进入「默认模型锁定」详情页，页面里的「默认模型锁定」卡片就是配置入口。
2. 在「模型提供方」下拉框选择提供方；「默认模型」下拉框会自动列出该提供方当前已注册的模型。
3. 选择后点「保存并应用」。保存成功后卡片顶部显示新的锁定值，新会话立即使用该模型；锁定同时持久化到 profile 的覆盖配置里，重启后保持。

当前锁定值若不在目录中（例如提供方暂时离线），下拉框仍会补一行标出它，卡片不会因此错乱。

### 配置存储位置

插件包自带的 `cordis.patch.yml` 只提供首次安装时的默认锁定值：

```yaml
- insert:
    - id: default-model-lock
      name: "@ltw2522/dsh-default-model-lock"
      config:
        provider: deepseek-account
        model: deepseek-flash
```

在卡片里保存会通过核心 `configEditor` 把新的 `provider` / `model` 写成 profile 目录 `cordis.patch.yml` 中同 `id` 的覆盖行；之后以覆盖行为准。仍可手动编辑这两处并重载插件，但推荐用卡片。

## 实现

Host + Client 两部分：

- `index.js`（Host）：依赖核心服务 `agentDefaultModel`。在 `apply` 中包装 `saveSelection` 与 `currentSelection`，通过 `ctx.effect` 在停用/卸载时恢复原方法；并注册两条同源 Web 路由供卡片读写：
  - `GET /default-model-lock/api/state`：返回当前锁定值，并枚举 `llm.listProviders()` / `llm.listModels(id)`（单个提供方失败或 5 秒超时只记 warning，不阻断其它项）。
  - `POST /default-model-lock/api/lock`：校验 `provider` / `model` 为限长非空字符串后调用 `configEditor.edit(entry, () => ({ provider, model }))` 写回 profile，并把原生默认模型保存值同步到新模型；保存前先更新内存锁，兼容 Loader 的原地热更新与重启两种路径。
- `client.js`（Client，无构建步骤的 lazy-CJS 模块）：通过 `window.__ModuleLoader__.load` 注册模块，`exports.apply` 中向 `plugins.bundle.config` 插槽注册卡片组件，按宿主主题变量渲染下拉框与保存按钮，随文档语言显示中文或英文。

## 文件

- `index.js` Host 逻辑与 Web 路由
- `client.js` 插件详情页卡片
- `cordis.patch.yml` 安装时的默认锁定配置
- `locale/zh.json`、`locale/en.json` 插件卡片标题与描述
- `test/offline.test.mjs` 离线回归：Host 拦截/漂移兜底/保存持久化/目录容错，Client 注册与交互渲染
