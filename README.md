# mw-api-test

一个 [Agent Skill](https://agentskills.io)：让 AI 编程助手（Claude Code、GitHub Copilot、Cursor、Codex、Gemini CLI 等）直接调用 MediaWiki API——发请求、看 JSON 响应、编辑页面。

默认面向萌娘百科：匿名读取被限制得很紧，脚本默认就走登录 / cookie 凭据（凭据放 `.env`，绝不进仓库），只有用户明确要求匿名时才用 `--no-login` / `--no-auth`。

## 安装

需要 GitHub CLI 2.9x+：

```bash
gh skill install Mustafabot/mw-api-test mw-api-test --agent claude-code --scope user
```

`--agent` 可换成 `github-copilot` / `cursor` / `codex` / `gemini-cli` 等任一支持的宿主；`--scope` 默认 project（装进当前 git 仓库），日常自用建议 user。装完在技能目录里跑一次：

```bash
npm install
```

（脚本依赖 `wiki-saikou` 与 `dotenv`。）

也可以手动安装：clone 本仓库，把 `mw-api-test/` 整个目录复制进你的 agent 技能目录，再在其中 `npm install`。

## 用法

完整文档见 [`mw-api-test/SKILL.md`](mw-api-test/SKILL.md)——agent 会自动读取它。速览：

```bash
# 看本次会读取哪些站点 / 账号 / 环境变量（不发请求）
npx tsx mw-api-test.ts --show-env

# 查询最近更改
npx tsx mw-api-test.ts --action=query --list=recentchanges --rclimit=3 --rcprop="title|ids|timestamp"

# 编辑页面
npx tsx mw-api-test.ts --action=edit --title=Module:Example --text="content" --summary="fix: description"
```

凭据通过环境变量或 `.env` 配置（`MW_<站点>_<账号>_USERNAME` / `_PASSWORD` / `_COOKIE` 等），变量名拼法与查找顺序详见 SKILL.md；`wikis.json` 只存站点地址，可以放心分享。

## 开发

`evals/auth-cases.mjs` 是离线行为回归（本地 stub MediaWiki + spawn 真实 CLI，断言退出码、输出与登录/cookie 行为）：

```bash
npm install
node evals/auth-cases.mjs
```

## License

MIT
