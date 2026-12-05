/**
 * Offline behavioural tests for mw-api-test.ts 的站点、账号与 cookie 解析。
 *
 * Run: node evals/auth-cases.mjs
 *
 * 每个用例都用本地 stub 起一个 MediaWiki API，再 spawn 真实 CLI，
 * 断言只看可观察结果：退出码、输出了什么、请求里带了什么 cookie、登录了几次。
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStubServer } from './stub-mw-api.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT = resolve(HERE, '..', 'mw-api-test.ts');

const results = [];

function shQuote(s) {
	return /^[A-Za-z0-9_./:=@+-]+$/.test(s) ? s : `"${s.replace(/"/g, '\\"')}"`;
}

function runCli({ args, env, cwd }) {
	return new Promise((resolvePromise) => {
		const cmd = ['npx', 'tsx', SCRIPT, ...args].map(shQuote).join(' ');
		const child = spawn(cmd, { cwd, env, shell: true });
		let stdout = '';
		let stderr = '';
		child.stdout.on('data', (d) => (stdout += d));
		child.stderr.on('data', (d) => (stderr += d));
		child.on('close', (code) => resolvePromise({ code, stdout, stderr }));
	});
}

function baseEnv(extra = {}) {
	const env = { ...process.env };
	for (const key of Object.keys(env)) {
		if (key.startsWith('MOEGIRL_') || key.startsWith('MW_')) delete env[key];
	}
	return { ...env, ...extra };
}

function parseJson(text) {
	const trimmed = text.trim();
	if (!trimmed) return undefined;
	try {
		return JSON.parse(trimmed);
	} catch {
		return undefined;
	}
}

function userinfo(json) {
	return json?.query?.userinfo;
}

function isAnon(json) {
	const ui = userinfo(json);
	return Boolean(ui && ('anon' in ui || ui.id === 0));
}

async function testCase(name, fn) {
	try {
		await fn();
		results.push({ name, ok: true });
		console.log(`PASS  ${name}`);
	} catch (error) {
		results.push({ name, ok: false, error: error.message });
		console.log(`FAIL  ${name}\n      ${error.message}`);
	}
}

function assert(cond, message) {
	if (!cond) throw new Error(message);
}

const server = createStubServer();
const apiUrl = await server.listen();
console.log(`stub API: ${apiUrl}\nscript:   ${SCRIPT}\n`);

const workRoot = mkdtempSync(join(tmpdir(), 'mw-api-auth-'));
const configPath = join(workRoot, 'wikis.json');
writeFileSync(
	configPath,
	JSON.stringify(
		{
			defaultWiki: 'other',
			wikis: {
				zh: { apiUrl },
				other: { apiUrl },
			},
		},
		null,
		2,
	),
);

const run = (args, extraEnv = {}) =>
	runCli({
		args,
		env: baseEnv({ MW_API_TEST_WIKIS: configPath, ...extraEnv }),
		cwd: workRoot,
	});

try {
	// ---------------------------------------------------------------- A1
	await testCase('A1 萌娘旧变量对 zh 仍然有效', async () => {
		const before = server.state.loginSuccess;
		const r = await run(
			['--wiki=zh', '--action=query', '--meta=userinfo'],
			{ MOEGIRL_CLIENT_USERNAME: 'StubBot', MOEGIRL_CLIENT_PASSWORD: 'stubpass' },
		);
		assert(r.code === 0, `exit=${r.code} stderr=${r.stderr.slice(0, 300)}`);
		assert(userinfo(parseJson(r.stdout))?.name === 'StubBot', `userinfo=${r.stdout.slice(0, 200)}`);
		assert(server.state.loginSuccess - before === 1, `应登录 1 次，实际 ${server.state.loginSuccess - before}`);
	});

	// ---------------------------------------------------------------- A2
	await testCase('A2 萌娘旧变量不外溢到其他站点', async () => {
		const before = server.state.loginSuccess;
		const r = await run(
			['--wiki=other', '--action=query', '--meta=userinfo'],
			{ MOEGIRL_CLIENT_USERNAME: 'StubBot', MOEGIRL_CLIENT_PASSWORD: 'stubpass' },
		);
		assert(r.code === 0, `exit=${r.code} stderr=${r.stderr.slice(0, 300)}`);
		assert(isAnon(parseJson(r.stdout)), `应为匿名响应，实际 ${r.stdout.slice(0, 200)}`);
		assert(server.state.loginSuccess - before === 0, '不应尝试登录');
		assert(/未登录/.test(r.stderr), `stderr 应提示未登录，实际 ${r.stderr.slice(0, 200)}`);

		const shown = await run(
			['--show-env', '--wiki=other'],
			{ MOEGIRL_CLIENT_USERNAME: 'StubBot', MOEGIRL_CLIENT_PASSWORD: 'stubpass' },
		);
		assert(!/MOEGIRL_CLIENT_/.test(shown.stdout), `--show-env 不应列出萌娘变量：${shown.stdout}`);
	});

	// ---------------------------------------------------------------- A3
	await testCase('A3 站点名 + 账号别名 的环境变量生效', async () => {
		const before = server.state.loginSuccess;
		const r = await run(
			['--wiki=other', '--account=stubbot', '--action=query', '--meta=userinfo'],
			{ MW_OTHER_STUBBOT_USERNAME: 'StubBot', MW_OTHER_STUBBOT_PASSWORD: 'stubpass' },
		);
		assert(r.code === 0, `exit=${r.code} stderr=${r.stderr.slice(0, 300)}`);
		assert(userinfo(parseJson(r.stdout))?.name === 'StubBot', `userinfo=${r.stdout.slice(0, 200)}`);
		assert(server.state.loginSuccess - before === 1, `应登录 1 次，实际 ${server.state.loginSuccess - before}`);
	});

	// ---------------------------------------------------------------- A4
	await testCase('A4 跨站通用的账号变量也能命中', async () => {
		const before = server.state.loginSuccess;
		const r = await run(
			['--wiki=other', '--account=stubbot', '--action=query', '--meta=userinfo'],
			{ MW_STUBBOT_USERNAME: 'StubBot', MW_STUBBOT_PASSWORD: 'stubpass' },
		);
		assert(r.code === 0, `exit=${r.code} stderr=${r.stderr.slice(0, 300)}`);
		assert(userinfo(parseJson(r.stdout))?.name === 'StubBot', `userinfo=${r.stdout.slice(0, 200)}`);
		assert(server.state.loginSuccess - before === 1, `应登录 1 次，实际 ${server.state.loginSuccess - before}`);
	});

	// ---------------------------------------------------------------- A5
	await testCase('A5 cookie 变量支持 @文件路径，并随请求发出', async () => {
		const sid = [...server.state.sessions.keys()][0];
		assert(sid, 'stub 里应已有登录会话');
		const cookieFile = join(workRoot, 'cookies.txt');
		writeFileSync(cookieFile, `stubmwSession=${sid}\n`);

		const before = server.state.loginSuccess;
		const r = await run(
			['--wiki=other', '--action=query', '--meta=userinfo'],
			{ MW_OTHER_COOKIE: '@' + cookieFile },
		);
		assert(r.code === 0, `exit=${r.code} stderr=${r.stderr.slice(0, 300)}`);
		assert(userinfo(parseJson(r.stdout))?.name === 'StubBot', `userinfo=${r.stdout.slice(0, 200)}`);
		assert(server.state.loginSuccess - before === 0, '使用 cookie 时不应再登录');

		const last = server.state.requests[server.state.requests.length - 1];
		assert(
			typeof last.cookie === 'string' && last.cookie.includes('stubmwSession=' + sid),
			`请求应带上 cookie，实际 ${JSON.stringify(last.cookie)}`,
		);
	});

	// ---------------------------------------------------------------- A6
	await testCase('A6 --show-env 列出变量名且不泄露密码', async () => {
		const r = await run(
			['--show-env', '--wiki=other', '--account=stubbot'],
			{ MW_OTHER_STUBBOT_USERNAME: 'StubBot', MW_OTHER_STUBBOT_PASSWORD: 'stubpass' },
		);
		assert(r.code === 0, `exit=${r.code} stderr=${r.stderr.slice(0, 300)}`);
		assert(/MW_OTHER_STUBBOT_USERNAME（已设置）/.test(r.stdout), `输出应含已设置的用户名变量：${r.stdout}`);
		assert(/MW_OTHER_STUBBOT_PASSWORD（已设置）/.test(r.stdout), `输出应含已设置的密码变量：${r.stdout}`);
		assert(!r.stdout.includes('stubpass'), '输出不应包含密码的值');
		assert(/站点名：other/.test(r.stdout), `输出应含站点名：${r.stdout}`);
	});

	// ---------------------------------------------------------------- A7
	await testCase('A7 未知站点名报错并列出可用名字', async () => {
		const r = await run(['--wiki=nope', '--action=query', '--meta=userinfo']);
		assert(r.code !== 0, `应报错退出，实际 exit=${r.code}`);
		assert(/未知的站点名/.test(r.stderr), `stderr=${r.stderr.slice(0, 300)}`);
		assert(/zh/.test(r.stderr) && /other/.test(r.stderr), `应列出可用名字：${r.stderr.slice(0, 300)}`);
	});

	// ---------------------------------------------------------------- A8
	await testCase('A8 --no-login 触发登录错误时提示去掉该开关', async () => {
		const r = await run(['--wiki=other', '--action=edit', '--title=Sandbox:Test', '--text=hello', '--no-login']);
		assert(r.code === 0, `exit=${r.code} stderr=${r.stderr.slice(0, 300)}`);
		assert(/--no-login/.test(r.stderr), `stderr 应提到 --no-login：${r.stderr.slice(0, 300)}`);
		assert(/去掉/.test(r.stderr), `stderr 应提示去掉该开关：${r.stderr.slice(0, 300)}`);
	});

	// ---------------------------------------------------------------- A9
	await testCase('A9 既无账号也无 cookie 时匿名请求并提示', async () => {
		const r = await run(['--wiki=other', '--action=query', '--list=recentchanges', '--rclimit=1']);
		assert(r.code === 0, `exit=${r.code} stderr=${r.stderr.slice(0, 300)}`);
		assert(parseJson(r.stdout)?.query?.recentchanges?.[0]?.title === 'PublicPage', `响应异常：${r.stdout.slice(0, 200)}`);
		assert(/未登录/.test(r.stderr), `stderr 应提示未登录：${r.stderr.slice(0, 300)}`);
	});

	// --------------------------------------------------------------- A10
	await testCase('A10 未指定 --wiki 时使用 defaultWiki', async () => {
		const r = await run(['--show-env']);
		assert(r.code === 0, `exit=${r.code} stderr=${r.stderr.slice(0, 300)}`);
		assert(/站点名：other/.test(r.stdout), `应使用 defaultWiki=other：${r.stdout}`);
	});

	// --------------------------------------------------------------- A11
	await testCase('A11 --api-url 可用，并走跨站账号变量', async () => {
		const before = server.state.loginSuccess;
		const r = await run(
			[`--api-url=${apiUrl}`, '--action=query', '--meta=userinfo'],
			{ MW_BOT_USERNAME: 'StubBot', MW_BOT_PASSWORD: 'stubpass' },
		);
		assert(r.code === 0, `exit=${r.code} stderr=${r.stderr.slice(0, 300)}`);
		assert(userinfo(parseJson(r.stdout))?.name === 'StubBot', `userinfo=${r.stdout.slice(0, 200)}`);
		assert(server.state.loginSuccess - before === 1, `应登录 1 次，实际 ${server.state.loginSuccess - before}`);
	});
	// --------------------------------------------------------------- A12
	await testCase('A12 --no-login 即使有账号密码也不登录', async () => {
		const before = server.state.loginAttempts;
		const r = await run(
			['--wiki=other', '--account=stubbot', '--action=query', '--meta=userinfo', '--no-login'],
			{ MW_OTHER_STUBBOT_USERNAME: 'StubBot', MW_OTHER_STUBBOT_PASSWORD: 'stubpass' },
		);
		assert(r.code === 0, `exit=${r.code} stderr=${r.stderr.slice(0, 300)}`);
		assert(server.state.loginAttempts - before === 0, `--no-login 下不应有登录尝试，实际 ${server.state.loginAttempts - before}`);
		assert(isAnon(parseJson(r.stdout)), `应为匿名响应，实际 ${r.stdout.slice(0, 200)}`);
	});

	// --------------------------------------------------------------- A13
	await testCase('A13 --strict-auth 在缺账号与 cookie 时报错退出', async () => {
		const r = await run(['--wiki=other', '--action=query', '--meta=userinfo', '--strict-auth']);
		assert(r.code !== 0, `应报错退出，实际 exit=${r.code}`);
		assert(/--strict-auth/.test(r.stderr), `stderr 应提到 --strict-auth：${r.stderr.slice(0, 300)}`);
	});
	// --------------------------------------------------------------- A14
	await testCase('A14 errors 数组形式的匿名拒绝也能识别为缺登录态', async () => {
		const anon = await run(['--wiki=other', '--action=query', '--list=restricted']);
		assert(anon.code === 0, `exit=${anon.code} stderr=${anon.stderr.slice(0, 300)}`);
		assert(/action-notallowed/.test(anon.stderr), `stderr 应指出错误码：${anon.stderr.slice(0, 400)}`);
		assert(/缺登录态/.test(anon.stderr), `stderr 应提示缺登录态：${anon.stderr.slice(0, 400)}`);

		const flagged = await run(['--wiki=other', '--action=query', '--list=restricted', '--no-login']);
		assert(flagged.code === 0, `exit=${flagged.code} stderr=${flagged.stderr.slice(0, 300)}`);
		assert(/去掉该参数/.test(flagged.stderr), `stderr 应提示去掉 --no-login：${flagged.stderr.slice(0, 400)}`);
	});

	// --------------------------------------------------------------- A15
	await testCase('A15 --path 找不到字段时退出码为 1', async () => {
		const r = await run(['--wiki=other', '--action=query', '--list=recentchanges', '--rclimit=1', '--path=query.nope']);
		assert(r.code === 1, `退出码应为 1，实际 ${r.code}`);
		assert(/not found/.test(r.stderr), `stderr 应说明字段不存在：${r.stderr.slice(0, 300)}`);
	});
} finally {
	await server.close();
	rmSync(workRoot, { recursive: true, force: true });
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
if (failed.length) {
	console.log('failed: ' + failed.map((f) => f.name.split(' ')[0]).join(', '));
	process.exitCode = 1;
}
