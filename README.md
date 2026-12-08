# 中国移动「签到有礼」Surge 模块（保守版）

用于 `wx.10086.cn` 的 mark31 签到活动。非中国移动官方项目；接口可能变化。**只捕获有效凭据，定时签到默认关闭，不自动领取或兑换奖励。**

## 文件与安装

- `cmcc-checkin.js`：捕获及签到脚本；模块使用固定 Git commit 的 HTTPS 脚本地址，避免远程分支更新静默更换代码。
- `cmcc-checkin.sgmodule`：Surge 模块。安装前阅读全部代码及下列限制。
- `test.js`：纯 Node.js VM 模拟测试，全部请求由假响应代替，无依赖。运行 `node test.js`。

推荐安装 **v0.1.3**：[下载模块](https://cdn.jsdelivr.net/gh/jiuyueqingcheng/cmcc-surge-checkin-safe@v0.1.3/cmcc-checkin.sgmodule)。版本标签便于查找；如需不可变模块地址，将标签替换为 GitHub 显示的完整提交 SHA。模块内脚本绑定不可变提交。通过 Surge 模块安装入口导入，先停用旧版，仅保留一份；同 URL 的 response 脚本只执行首个启用且匹配的脚本。

### 模块参数（安装或编辑模块参数时填写）

| 参数 | 默认值 | 操作说明 |
| --- | --- | --- |
| `capture` | `true` | `true` 开启 Cookie 捕获，`false` 关闭。关闭后不写凭据、不通知、不发请求，不删除已存凭据，也不关闭已有凭据的签到能力。 |
| `capture_notify` | `true` | `true` 成功捕获通知，`false` 成功时静默；同一分钟内重复成功不刷屏。校验失败仍可能提示安全错误。 |
| `auto_checkin` | `false` | `false` 关闭自动签到，定时触发立即返回，不查询、不写存储；确认捕获成功且愿意自动签到后改为 `true`。 |
| `cron` | `15 9 * * *` | 五段 cron（分 时 日 月 周），默认设备当地时间09:15；例如 `30 20 * * *` 是每日20:30。只填表达式，不加引号。 |

布尔参数只接受小写 `true` / `false`，不是中文“开/关”。关闭所有自动行为需要将 `capture`、`auto_checkin` 都设为 `false`，或停用模块。cron 行存在不等于已获准签到；脚本内开关默认拒绝签到。参数不是修改已有 Cookie，也不会延长24小时本地上限。

遵循 Surge 官方当前文档使用 `#!arguments`、`#!arguments-desc` 和 `{{{name}}}` 占位符；不是未经文档确认的 `argument-list` / `argument-desc`。模块参数元数据与脚本 `argument` 是两层：后者把替换后的开关字符串交给 `$argument`。官方参数表章节标注 Mac 5.5.0+，未明确列出 iOS 最低版本；请使用支持参数表的当前 Surge iOS。若安装界面没有参数编辑入口，先检查版本，不要绕过占位符自行强行启用。

用户自行决定是否启用 MITM，并安装及信任 Surge CA；模块仅追加 `wx.10086.cn`，不会替用户安装证书。然后正常打开官方签到页加载状态，**不必再次点击签到、补签或领奖**。成功捕获通知“捕获成功：已验证并保存本机登录凭据”。不要分享请求头、Surge 存储或诊断包。

需要查询时可在 Surge 脚本编辑器运行不带参数的脚本，只查状态。无参数不会签到；`mode=checkin&auto_checkin=true` 才明确启用签到，兼容旧版手动 `argument=checkin`。cron 使用设备本地时区，提交日期始终为 UTC+8；避免中国午夜附近执行。`wake-system=true` 只提高后台唤醒机会，不保证 iOS 永不漏跑。

### v0.1.3 响应大小门槛修复

唯一功能变更：捕获规则的 `max-size` 从 `65536`（64KiB）提高到 `262144`（256KiB），仍保留有限上限。Surge 文档说明：响应体超过此值会直接透传并跳过脚本，而非进入脚本后校验失败。因此约78KB的有效响应会被旧规则跳过，新规则可通过大小门槛。超过256KiB仍会跳过；此调整不保证所有未来响应都能捕获。

JavaScript 与 v0.1.2 完全相同，继续绑定原不可变脚本提交；四个参数及 `auto_checkin=false` 默认值不变。新增完全合成的78000字节 JSON 回归测试，断言模块实际配置的上限足够、旧上限会拒绝，并模拟捕获保存/通知且零出站请求；未使用任何真实响应体。**仅离线验证大小门槛和脚本行为，未验证 Surge 真机触发。**

### v0.1.2 通知修复（保留）

旧版只在首次、失效或本地过期后捕获时通知；24小时内重复捕获会成功更新凭据但静默。新版在成功验证且保存后通知，60秒防刷屏，可由 `capture_notify` 关闭。不把没有弹窗直接归因于推送权限；安装模块本身也不会产生捕获通知，需要实际加载匹配的官方状态请求。未匹配、非POST、非200、正在执行本脚本请求或响应超过当前模块上限（v0.1.3为256KiB）时仍可能安全跳过。`full-header-mode` 头数组和 Number 状态字段均保持官方定义，不引入猜测的HTTP状态行解析。

**发布过程未安装或启用新版模块，未调用任何实时中国移动接口；离线测试通过不代表已经在 Surge 真机成功运行。**

## 捕获与请求安全

捕获严格匹配无查询参数的 `POST https://wx.10086.cn/qwhdhub/api/mark/mark31/markstatus`。要求 HTTP 200、业务 `success:true` / `code:SUCCESS`、中国当天唯一有效状态。从关联请求中读取凭据，因此捕获本身不发额外网络请求。失败捕获不覆盖已有凭据。

`full-header-mode=true` 使用 `{field,value}` 数组，保留多行 Cookie，再以 `; ` 合并；也兼容普通对象请求头。仅保留 Cookie、login-check、User-Agent、同站 Referer、可选 X-Requested-With。Origin 与 JSON Content-Type 固定构造。Referer 的临时参数只留在本机。

Surge 官方当前文档定义 `$response.status` 为 **Number**，HTTP 客户端回调同样提供 `response.status`。脚本用 `Number(...)` 比较 200；兼容数值字符串，故意拒绝未文档化的 `HTTP/1.1 200 OK` 整行字符串。full-header-mode 改变的是请求/响应头形态，不改变状态字段。最低要求 Surge iOS 5.9.0+，因为禁止自动重定向参数从此版本开始受支持；对应 Mac 为 5.5.0+，未进行 Mac 实机验证。

凭据写入 Surge `$persistentStore`，不记录到日志或通知，不发送给托管平台。运行时仅携带凭据访问中国移动同源的 `markstatus` 与 `domark`，禁用重定向。GitHub 仅提供静态代码。Surge 持久存储不是额外加密保险箱，流量查看器仍可能显示实际请求。

## 签到策略与重要限制

- **凭据捕获满24小时即停止使用，须手动打开官方签到页重新捕获。** 这是本地安全上限，不是服务端 Cookie 寿命；不是删除本地凭据。这一限制意味着本版本不能长期无人值守每日签到。自身请求有锁保护，不会延长捕获时间。HTTP 401/403 标记失效，其他未知业务错误只停止。
- 未明确使用 `mode=checkin&auto_checkin=true`（或兼容的 `argument=checkin`）时不提交签到；无参数只查询，关闭定时签到则不查询。仅当天状态 `0` 允许签到；状态 `1` 跳过重复签到，`2` 作为含义未明确的特殊状态安全跳过。
- 签到体为 `{date:"YYYYMMDD"}`，日期固定 UTC+8 当天，不补签、不支持任意日期。
- 每个中国日期最多一次本地提交尝试：发送前持久化意图；超时或业务错误不重发，只做一次事后状态查询；当天状态变成 `1` 才报告已确认。`PRIZE_NO_CONFIG` 不能单独判成签到失败，也不能单独作为成功依据。
- 已有或损坏的尝试记录均阻止重发，不要为重试删除记录。每日记录逐日增加，没有自动清理。
- 90秒所有者锁及提交前复核防止常见重入，但 Surge 存储不提供原子 compare-and-swap，不能保证跨进程或跨设备严格互斥。只安装一份、使用一个账户；不要并行运行多个副本。切换账户同日仍保守共用尝试记录。
- 单请求超时12秒，cron 脚本超时60秒。提交前后核对中国日期，但无法完全消除网络传输跨日风险。
- **没有实现奖励领取、兑换、订购或支付接口。** 签到成功、累计奖励可领取、流量券到账和流量兑换是不同阶段。`UNUSED` 表示待使用，不代表流量已经生效；奖励一律手动处理。
- 测试包含人工构造的累计从4到5、`PRIZE_NO_CONFIG` 后状态由0变1等情形，仅用于模拟回归，全部凭据均为 `fixture` 假数据，不包含原始捕获或账户信息。

## 验证与审查

`node --check cmcc-checkin.js`、`node --check test.js`，然后 `node test.js`。共43项离线测试：合成78000字节响应的模块大小门槛及捕获回归、开关严格解析、关闭捕获零写入、成功通知及60秒防刷屏、默认关闭定时任务零请求、cron占位符替换和签到路由，以及原有凭据过期边界、未来时间、401/403、重定向、错误响应、状态缺失/重复/未知、重入、跨日、持久化失败、超时不重发、特殊奖品状态、多行 Cookie、头注入、异站 Referer、错误捕获不覆盖凭据及自发请求不续期。

公开发布白名单仅为上述三个文件与本 README；没有真实 Cookie、账号、令牌、原始捕获、个人会话编号或本机路径。模块更新须重新审查固定提交代码；不要盲目替换为可变分支 URL。

## Surge 官方依据

- [模块参数表：arguments、arguments-desc、三大括号占位符](https://manual.nssurge.com/profile/module.html)
- [HTTP API 只读模块、脚本及资源状态](https://manual.nssurge.com/tools/http-api.html)

- [脚本配置与 full-header-mode](https://manual.nssurge.com/scripting/overview.html)
- [HTTP response 输入及 Number 状态字段](https://manual.nssurge.com/scripting/http-response.html)
- [HTTP 客户端、持久存储、timeout 与 auto-redirect](https://manual.nssurge.com/scripting/api.html)
- [cron 与 wake-system](https://manual.nssurge.com/scripting/cron.html)
