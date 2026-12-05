---
name: mw-api-test
description: Send requests to MediaWiki API and inspect JSON responses. Use this skill whenever the user wants to test, explore, or debug MediaWiki API endpoints, check API response formats, verify what a specific API action returns, or understand the structure of MW API JSON output. Triggers on "test API", "API request", "what does X API return", "check API response", "MW API", "MediaWiki API", "API JSON format", or any request involving inspecting MediaWiki API behavior — even if the user doesn't explicitly say "API test".
license: MIT
---

# MediaWiki API Test Skill

这个技能提供一个脚本，用来请求 MediaWiki API、查看返回的 JSON、以及编辑页面。脚本自带依赖，可以整体复制到任意位置使用。

**命令都在本技能目录中执行**，下文命令里的路径都相对该目录。从别的工作目录调用时，把脚本路径换成 `npx tsx <技能目录>/mw-api-test.ts`。

## 默认按登录身份请求

脚本默认就是登录请求：有账号就登录，有 cookie 就带上 cookie。示例命令里不出现 `--no-login` 与 `--no-auth`，因为这两个开关会让请求丢掉登录态，接口需要登录时会直接失败。

只有用户明确要求匿名访问、要求对比登录与置为匿名的结果，或者确认账号不可用时，才加这两个开关。第一次请求失败时，先确认本次是否本该登录（`--show-env` 能看出读了哪些变量），不要换着参数反复重试。

萌娘百科对匿名请求限制得很紧：除 `meta=siteinfo`、`meta=tokens` 这类站点级接口外，`list=recentchanges`、`list=allpages` 之类的读取接口都会返回 `Unauthorized API call`。在这种站点上带 `--no-login` 基本必然失败，所以默认就该带登录态。

## 安装依赖

```bash
npm install
```

## 运行

```bash
npx tsx mw-api-test.ts --action=<action> [options] [--key=value...]
```

### 选项

| 参数 | 说明 | 默认 |
|------|------|------|
| `--action=ACTION` | MediaWiki API action（必填） | — |
| `--wiki=NAME` | 站点名，取自 `wikis.json` | `zh` |
| `--api-url=URL` | 直接指定接口地址 | — |
| `--account=NAME` | 账号别名，用于拼环境变量 | `bot` |
| `--show-env` | 打印本次会读取的站点、账号与变量名，不发请求 | — |
| `--cookie=STRING` | Cookie 请求头的值，`@` 开头时按文件路径读取 | — |
| `--no-login` | 排障用：不登录，只发送已有的 cookie | — |
| `--no-auth` | 排障用：不登录也不发送 cookie | — |
| `--strict-auth` | 缺账号与 cookie 时报错退出 | 继续匿名请求 |
| `--path=PATH` | 从响应里取嵌套字段（点号分隔） | 整个响应 |
| `--continue=N` | 跟随 continuation 翻页，最多 N 页 | 0 |
| `--from-file=PATH` | 从本地文件读页面内容，覆盖 `--text` | — |
| `--raw` | 输出压缩后的 JSON | 格式化输出 |

其余 `--key=value` 都会当作接口参数传给服务端。数字会自动转换，`--rclimit=max` 这种写法保持原样。

## 站点配置：wikis.json

本目录下的 `wikis.json` 保存常用站点，加站点只要改这个文件，不用改代码：

```json
{
  "defaultWiki": "zh",
  "wikis": {
    "zh": { "apiUrl": "https://mzh.moegirl.org.cn/api.php" },
    "cm": { "apiUrl": "https://commons.moegirl.org.cn/api.php" },
    "mywiki": { "apiUrl": "https://example.org/w/api.php", "account": "main", "cookie": "@cookies/mywiki.txt" }
  }
}
```

- 条目支持 `apiUrl`（必填）、`account`（默认账号别名）、`cookie`（`@` 开头时按文件路径读取）。
- 凭据不要写进这个文件，放在 `.env` 里，配置文件就可以放心分享。
- 配置文件路径可以用 `MW_API_TEST_WIKIS` 改成别的位置。
- 名字在配置里找不到时会报错并列出可用名字，不会悄悄换成别的站点。
- 没有配置文件时使用内置的 `zh` 与 `cm` 地址。

## 账号与 cookie 的配置

站点名与账号别名都转成大写、非字母数字换成下划线，再拼成环境变量名。以站点 `mywiki`、账号 `bot` 为例：

| 用途 | 环境变量 |
|------|----------|
| 用户名 | `MW_MYWIKI_BOT_USERNAME` |
| 密码 | `MW_MYWIKI_BOT_PASSWORD` |
| cookie | `MW_MYWIKI_BOT_COOKIE`，其次 `MW_MYWIKI_COOKIE` |

直接给 `--api-url` 时没有站点名，用主机名代替，例如 `https://example.org/w/api.php` 得到 `EXAMPLE_ORG`。

用户名与密码的查找顺序，先命中的生效：

1. `MW_<站点>_<账号>_USERNAME` / `_PASSWORD`
2. `MW_<账号>_USERNAME` / `_PASSWORD`，适合多个站点共用一个账号
3. 仅萌娘百科（站点名为 `zh`、`cm`，或主机名属于 `moegirl.org.cn`）：`MOEGIRL_CLIENT_<账号>_USERNAME` / `_PASSWORD`
4. 仅萌娘百科的 `bot` 账号：`MOEGIRL_CLIENT_USERNAME` / `MOEGIRL_CLIENT_PASSWORD`

cookie 的查找顺序：`--cookie=` → 条目里的 `cookie` → `MW_<站点>_<账号>_COOKIE` → `MW_<站点>_COOKIE` → `MW_API_TEST_COOKIE`。任何一处的值以 `@` 开头都按文件路径读取，相对路径从当前目录算起。

萌娘的旧变量只作用于萌娘自己的站点，不会拿去登录别的站点。旧版依赖的 `MOEGIRL_*_SSO_TOKEN` 与 `MOEGIRL_SSO_USER_ID` 不再读取；确实需要那份 cookie 时，把同样的值填进 `MW_ZH_COOKIE` 或 `MW_CM_COOKIE`。这些变量留在 `.env` 里不会报错，只是不起作用。

`.env` 可以放在当前工作目录，也可以放在本技能目录，两处都会被读取。示例：

```dotenv
# 萌娘百科，bot 账号
MOEGIRL_CLIENT_USERNAME=xxx@bot
MOEGIRL_CLIENT_PASSWORD=yyy

# 萌娘百科，主账号
MOEGIRL_CLIENT_MAIN_USERNAME=某个用户名
MOEGIRL_CLIENT_MAIN_PASSWORD=zzz

# 其他站点
MW_MYWIKI_MAIN_USERNAME=某个用户名
MW_MYWIKI_MAIN_PASSWORD=zzz

# 用 cookie 认证的站点
MW_MYWIKI_COOKIE=@cookies/mywiki.txt
```

配置好之后先跑一次自检，确认变量名拼得对：

```bash
npx tsx mw-api-test.ts --show-env --wiki=mywiki --account=main
```

输出里会列出本次尝试过的变量名和是否命中，不打印密码与 cookie 的值。缺账号又没有 cookie 时，脚本会列出这些变量名，然后继续发匿名请求；要改成直接失败，加 `--strict-auth`。

## 常用 action

### query：最常用

**list**（取集合）：

```bash
npx tsx mw-api-test.ts --action=query --list=recentchanges --rclimit=3 --rcprop="title|ids|timestamp"
npx tsx mw-api-test.ts --action=query --list=allpages --apnamespace=0 --aplimit=5
npx tsx mw-api-test.ts --action=query --list=categorymembers --cmtitle=Category:Test --cmlimit=5
npx tsx mw-api-test.ts --action=query --list=logevents --letype=move --lelimit=5
npx tsx mw-api-test.ts --action=query --list=backlinks --bltitle=Main_Page --bllimit=5
npx tsx mw-api-test.ts --action=query --list=embeddedin --eititle=Template:Info --eilimit=5
```

**prop**（取指定页面的信息）：

```bash
npx tsx mw-api-test.ts --action=query --prop=revisions --titles=Main_Page --rvprop=content|timestamp
npx tsx mw-api-test.ts --action=query --prop=info --titles=Main_Page --inprop=url
npx tsx mw-api-test.ts --action=query --prop=categories --titles=Main_Page
npx tsx mw-api-test.ts --action=query --prop=images --titles=Main_Page
npx tsx mw-api-test.ts --action=query --prop=imageinfo --titles=File:Example.png --iiprop=url|size|mime
```

**meta**（站点级信息）：

```bash
npx tsx mw-api-test.ts --action=query --meta=siteinfo --siprop=general|namespaces
npx tsx mw-api-test.ts --action=query --meta=userinfo --uiprop=groups|rights
npx tsx mw-api-test.ts --action=query --meta=allmessages --ammessages=mainpage
npx tsx mw-api-test.ts --action=query --meta=tokens --type=csrf|patrol
```

`meta=userinfo` 返回 `anon` 或 `id=0` 表示本次没有登录，可以先用它确认身份。

### parse：渲染 wikitext

```bash
npx tsx mw-api-test.ts --action=parse --page=首页 --prop="text|sections"
npx tsx mw-api-test.ts --action=parse --text="{{Main Page}}" --contentmodel=wikitext --prop=text
```

### edit：编辑页面

脚本会自动加 `tags=Bot|AI-powered tool` 并把 `bot` 设为 `false`，编辑会出现在最近更改里。

```bash
npx tsx mw-api-test.ts --action=edit --title=Module:Example --text="content" --summary="fix: description"
npx tsx mw-api-test.ts --action=edit --title=Module:Example --from-file=temp/module.lua --summary="update"
npx tsx mw-api-test.ts --action=edit --title=Talk:Example --appendtext="\n== 新章节 ==\n内容" --summary="new section"
```

用主账号编辑时加 `--account=main`，对应的凭据按上面的顺序解析。

## 排障

- 请求报 `fetch failed`：接口地址有问题，先用 `--show-env` 看解析出来的地址。
- 返回 `readapidenied`、`permissiondenied`、`assertuserfailed`、`notloggedin`、`action-notallowed`（文案是 `Unauthorized API call`）：这个接口需要登录。检查账号与 cookie 的配置，不要靠加 `--no-login` 绕过；如果本次确实带了 `--no-login` 或 `--no-auth`，脚本会在标准错误里提示去掉它。这类错误可能出现在 `error` 字段里，也可能出现在 `errors` 数组里，脚本两种都会识别。
- 想知道某个接口返回什么字段：用小 limit 跑一次，把完整 JSON 展示出来，再决定用 `--path=` 取哪一段。
- 分页接口：响应顶层有 `continue` 对象，需要更多页时用 `--continue=N`。
- 管道符写法（如 `--rcprop="title|ids|timestamp"`）是 MediaWiki 的语法，不是逗号分隔；在 bash 里要给整个值加引号，避免被当成管道。
- 脚本报未知站点名：检查 `--wiki` 的拼写，报错里会列出 `wikis.json` 中可用的名字。

## 只在明确需要匿名访问时

下面两种写法会让请求丢掉登录态，只在用户明确要求这样做时使用：

```bash
# 只发 cookie，不登录
npx tsx mw-api-test.ts --action=query --meta=userinfo --wiki=zh --no-login

# 公开站点，完全不带认证
npx tsx mw-api-test.ts --action=query --meta=siteinfo --api-url=https://en.wikipedia.org/w/api.php --no-auth
```

## 在其他项目里使用

1. 把整个技能目录复制到目标环境的技能目录：
   ```bash
   cp -r mw-api-test <目标技能目录>/
   ```
2. 安装依赖：
   ```bash
   cd mw-api-test && npm install
   ```
3. 按需修改 `wikis.json`，补上自己的常用站点。
4. 运行：
   ```bash
   npx tsx mw-api-test.ts --action=query --meta=siteinfo
   ```
