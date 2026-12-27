# 客户端账号与远程激活接口

已提供头像入口、邮箱 / Google / Apple ID / GitHub 登录、系统浏览器授权、回调、会话恢复、刷新、退出与激活状态显示。所有服务地址在 `src/config/account.cjs` 中留空；未配置时不会生成测试身份或激活状态。

邮箱登录也在你的服务托管的网页完成。密码、邮箱验证码、注册、找回密码和第三方账号绑定由网页与服务实现；桌面程序不收集密码。邮箱输入可留空，填写后作为 login_hint 发送。

## 配置

发布前填写公共配置，再重启 / 打包：

| 字段 | 用途 |
| --- | --- |
| clientId | 桌面公开客户端标识，默认 local-code-studio-desktop |
| authorizeUrl | 浏览器统一登录 / 授权入口 |
| tokenUrl | 授权码交换 / 刷新令牌 |
| sessionUrl | 当前用户信息 |
| activationUrl | 当前用户授权状态 |
| logoutUrl | 注销远程会话 |
| providers | 默认 email、google、apple、github，可缩减 |

五个 URL 必须为同一来源的 HTTPS 地址，不含用户名、密码、查询参数、fragment。API 必须直接返回 JSON，不接受 HTTP 重定向。allowLoopbackHttp 默认 false；仅测试 / 本地服务开发时开启，且只接受 http://127.0.0.1。

Google、Apple、GitHub 的应用注册、客户端密钥和第三方回调地址在你的认证服务中配置，**密钥不能放入桌面包**。第三方先回调你的服务，服务校验身份，再签发自己的单次授权码返回桌面。不要在桌面回调 URL 中传第三方 token。

## 浏览器授权

客户端绑定 127.0.0.1 随机临时端口，在系统浏览器中打开 authorizeUrl，附加：

```text
client_id=local-code-studio-desktop
response_type=code
provider=email|google|apple|github
redirect_uri=http://127.0.0.1:<随机端口>/oauth/callback
state=<随机值>
code_challenge=<SHA256(code_verifier) 的 base64url 编码>
code_challenge_method=S256
login_hint=<邮箱，可选>
```

服务注册桌面公开客户端，允许 **127.0.0.1 + 任意临时端口 + 固定 /oauth/callback 路径**，不能放宽为任意重定向 URL。成功时跳转原始 redirect_uri，附加 code 和原样的 state。拒绝时可用 error=access_denied&state=...。

客户端校验 state、Host、路径、方法及单次消费；默认 3 分钟超时。支持取消和重新打开浏览器。关闭弹框保留正在进行的认证，再点击头像可查看进度。

## Token 接口

POST tokenUrl，Content-Type: application/json；不发送 client_secret：

```json
{
  "grant_type": "authorization_code",
  "client_id": "local-code-studio-desktop",
  "code": "服务签发的单次授权码",
  "code_verifier": "PKCE原值",
  "redirect_uri": "原始回调地址"
}
```

服务验证 PKCE、客户端、回调地址、授权码有效期和单次使用。成功返回：

```json
{
  "access_token": "访问令牌",
  "refresh_token": "刷新令牌",
  "token_type": "Bearer",
  "expires_in": 3600
}
```

expires_in 是正数秒，最长 7 天。refresh_token 可省略，没有时到期需重新登录。刷新请求：

```json
{"grant_type":"refresh_token","client_id":"local-code-studio-desktop","refresh_token":"现有刷新令牌"}
```

响应结构相同，支持刷新令牌轮换，省略 refresh_token 时沿用原值。认证失效请返回 HTTP 401，客户端清除本机身份；暂时故障请使用其他错误状态码。

## 用户与激活

GET sessionUrl，请求头 Authorization: Bearer <access_token>：

```json
{"id":"user-id","name":"显示名称","email":"user@example.com","provider":"google"}
```

id 必填，name / email 可空；provider 是 email / google / apple / github。只保留白名单字段，不渲染任意 HTML 或远程头像。

GET activationUrl，使用相同的 Bearer 头：

```json
{"status":"active","plan":"Pro","expires_at":"2027-12-31T23:59:59Z"}
```

status 支持 active / inactive / expired / revoked；plan 可空，expires_at 可为 null。到期的 active 响应按过期处理。网络错误、启动恢复验证期间显示待验证，不直接使用缓存激活结果。登录成功与激活成功分别判断。

当前仅实现远程授权状态与接口，不给编辑、RAG、构建等现有功能增加强制授权拦截。功能限制、设备数量和离线授权期限需在业务规则确定后接入；客户端状态显示不替代服务端权限校验。

## 退出登录

POST logoutUrl，Bearer 头，JSON：

```json
{"client_id":"local-code-studio-desktop","refresh_token":"现有刷新令牌"}
```

没有刷新令牌时省略该字段。服务撤销整条会话 / 对应刷新令牌链，返回 204 或 2xx JSON。客户端先清除本机身份、取消在途认证，再请求远程注销；失败会提示，不恢复本机身份。

## 保存与安全边界

凭据只在 Electron 主进程使用，不传给渲染层、聊天模型或 localStorage。使用系统 safeStorage 加密整个会话，在应用数据目录保存 account-session.enc。Linux basic_text / unknown 后端不用于持久化。安全存储不可用时只保留内存登录，并提示关闭后需重新登录。恢复时校验服务来源和 clientId，再请求服务验证用户及激活状态。

请求最长 12 秒，响应最多 64 KiB，禁止 API 重定向。仅显示固定错误文案，不展示原始服务端错误响应。退出、取消和超时会作废在途结果，避免延迟回调重新登录。

流程依据 [RFC 8252 原生应用外部浏览器授权与 loopback 回调](https://www.rfc-editor.org/rfc/rfc8252.html)。

## 验证

```sh
node --test test/account.test.cjs
node_modules/.bin/electron test/account-ui-smoke.cjs
node_modules/.bin/electron test/account-ui-smoke.cjs --configured
npm test
```

测试认证服务和凭据仅在 test 目录。界面测试使用独立临时用户数据，不打开真实第三方网站、不修改生产配置。
