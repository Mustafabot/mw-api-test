#!/usr/bin/env npx tsx
/**
 * MediaWiki API Test Tool
 * 发送请求到 MediaWiki API 并输出 JSON 响应。脚本自带依赖，可在任意目录运行。
 *
 * 用法（在本技能目录下执行）：
 *   npx tsx mw-api-test.ts --action=query --list=recentchanges --rclimit=5
 *   npx tsx mw-api-test.ts --action=query --meta=siteinfo --wiki=zh
 *   npx tsx mw-api-test.ts --show-env --wiki=zh
 *   npx tsx mw-api-test.ts --action=edit --title=Module:Test --text="content" --summary="fix"
 */

import { MediaWikiApi } from 'wiki-saikou';
import { readFileSync, existsSync } from 'fs';
import { dirname, isAbsolute, resolve } from 'path';
import { fileURLToPath } from 'url';
import process from 'process';
import { config as dotenvConfig } from 'dotenv';

// 依次尝试从当前目录与该脚本所在目录读取 .env
dotenvConfig();
dotenvConfig({ path: resolve(dirname(fileURLToPath(import.meta.url)), '.env') });

const SKILL_DIR = dirname(fileURLToPath(import.meta.url));
const DEFAULT_WIKI_NAME = 'zh';
const BUILTIN_WIKIS: Record<string, WikiEntry> = {
	zh: { apiUrl: 'https://mzh.moegirl.org.cn/api.php' },
	cm: { apiUrl: 'https://commons.moegirl.org.cn/api.php' },
};

/** 这些错误码通常意味着「本次请求缺少登录态」。 */
const AUTH_ERROR_CODES = new Set([
	'readapidenied',
	'permissiondenied',
	'assertuserfailed',
	'assertbotfailed',
	'assertnameduserfailed',
	'notloggedin',
	'mustbeloggedin',
	'action-notallowed',
]);

/** 错误文本里出现这些字样时，也按「需要登录」处理。 */
const AUTH_ERROR_TEXT = /unauthorized api call|not logged in|must be logged in|需要登录/i;

/** 用来表达「用法或配置有误」，由 main 统一输出并设置退出码。 */
class CliError extends Error {}

interface WikiEntry {
	apiUrl: string;
	account?: string;
	cookie?: string;
}

interface WikiConfig {
	defaultWiki: string;
	wikis: Record<string, WikiEntry>;
	source: string;
}

interface CliArgs {
	params: Record<string, string | number | boolean>;
	wiki: string;
	apiUrl: string;
	cookie: string;
	path: string;
	raw: boolean;
	noAuth: boolean;
	noLogin: boolean;
	strictAuth: boolean;
	showEnv: boolean;
	continueLimit: number;
	account: string;
	fromFile: string;
}

interface ResolvedSite {
	/** 站点名，用于推导环境变量；直接给 --api-url 时为空字符串。 */
	name: string;
	/** 环境变量中的站点键，例如 MZH_MOEGIRL_ORG_CN。 */
	envKey: string;
	host: string;
	apiUrl: string;
	entry: WikiEntry;
	/** 仅萌娘百科的站点会兼容 MOEGIRL_CLIENT_* 旧变量。 */
	isMoegirl: boolean;
}

interface CookieSource {
	label: string;
	value: string;
}

/** 把任意名字转成环境变量可用的片段：大写，非字母数字换成下划线。 */
function normalizeKey(name: string): string {
	return name
		.toUpperCase()
		.replace(/[^A-Z0-9]+/g, '_')
		.replace(/^_+|_+$/g, '');
}

function loadWikiConfig(): WikiConfig {
	const configPath = process.env['MW_API_TEST_WIKIS'] || resolve(SKILL_DIR, 'wikis.json');
	const wikis: Record<string, WikiEntry> = { ...BUILTIN_WIKIS };

	if (!existsSync(configPath)) {
		return { defaultWiki: DEFAULT_WIKI_NAME, wikis, source: '(内置 zh 与 cm)' };
	}

	let parsed: unknown;
	try {
		parsed = JSON.parse(readFileSync(configPath, 'utf8'));
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		console.error(`读取配置文件失败：${configPath}（${message}），改用内置的 zh 与 cm。`);
		return { defaultWiki: DEFAULT_WIKI_NAME, wikis, source: '(内置 zh 与 cm)' };
	}

	const container = parsed as { defaultWiki?: unknown; wikis?: unknown } | null;
	const entries = container && typeof container === 'object' && container.wikis && typeof container.wikis === 'object'
		? (container.wikis as Record<string, unknown>)
		: {};

	for (const [name, rawEntry] of Object.entries(entries)) {
		if (!rawEntry || typeof rawEntry !== 'object') {
			console.error(`配置文件 ${configPath} 里的条目 "${name}" 不是对象，已跳过。`);
			continue;
		}
		const entry = rawEntry as Record<string, unknown>;
		const apiUrl = typeof entry.apiUrl === 'string' ? entry.apiUrl.trim() : '';
		if (!apiUrl) {
			console.error(`配置文件 ${configPath} 里的条目 "${name}" 缺少 apiUrl，已跳过。`);
			continue;
		}
		wikis[name] = {
			apiUrl,
			account: typeof entry.account === 'string' && entry.account.trim() ? entry.account.trim() : undefined,
			cookie: typeof entry.cookie === 'string' && entry.cookie.trim() ? entry.cookie.trim() : undefined,
		};
	}

	const defaultWiki = typeof container?.defaultWiki === 'string' && container.defaultWiki.trim()
		? container.defaultWiki.trim()
		: DEFAULT_WIKI_NAME;

	return { defaultWiki, wikis, source: configPath };
}

function parseArgs(argv: string[]): CliArgs {
	const params: Record<string, string | number | boolean> = {};
	let wiki = '';
	let apiUrl = '';
	let cookie = '';
	let path = '';
	let raw = false;
	let noAuth = false;
	let noLogin = false;
	let strictAuth = false;
	let showEnv = false;
	let continueLimit = 0;
	let account = '';
	let fromFile = '';

	const valueFlags: Array<[string, (value: string) => void]> = [
		['--api-url=', (value) => (apiUrl = value)],
		['--wiki=', (value) => (wiki = value)],
		['--cookie=', (value) => (cookie = value)],
		['--path=', (value) => (path = value)],
		['--continue=', (value) => (continueLimit = Number(value) || 5)],
		['--account=', (value) => (account = value)],
		['--from-file=', (value) => (fromFile = value)],
	];

	for (const arg of argv) {
		if (arg === '--raw') {
			raw = true;
			continue;
		}
		if (arg === '--no-login') {
			noLogin = true;
			continue;
		}
		if (arg === '--no-auth') {
			noAuth = true;
			continue;
		}
		if (arg === '--strict-auth') {
			strictAuth = true;
			continue;
		}
		if (arg === '--show-env') {
			showEnv = true;
			continue;
		}

		const matched = valueFlags.find(([prefix]) => arg.startsWith(prefix));
		if (matched) {
			matched[1](arg.slice(matched[0].length));
			continue;
		}

		if (arg.startsWith('--') && arg.includes('=')) {
			const eqIdx = arg.indexOf('=');
			const key = arg.slice(2, eqIdx);
			const value = arg.slice(eqIdx + 1);
			if (value === 'max') {
				params[key] = 'max';
			} else if (/^\d+$/.test(value)) {
				params[key] = Number(value);
			} else {
				params[key] = value;
			}
			continue;
		}

		if (arg.startsWith('--')) {
			params[arg.slice(2)] = true;
		}
	}

	return {
		params,
		wiki,
		apiUrl,
		cookie,
		path,
		raw,
		noAuth,
		noLogin,
		strictAuth,
		showEnv,
		continueLimit,
		account,
		fromFile,
	};
}

function hostOf(apiUrl: string): string | null {
	try {
		return new URL(apiUrl).hostname;
	} catch {
		return null;
	}
}

function resolveSite(args: CliArgs, config: WikiConfig): ResolvedSite {
	if (args.apiUrl) {
		const host = hostOf(args.apiUrl);
		if (!host) throw new CliError(`接口地址无效：${args.apiUrl}`);
		return {
			name: '',
			envKey: normalizeKey(host),
			host,
			apiUrl: args.apiUrl,
			entry: { apiUrl: args.apiUrl },
			isMoegirl: host.endsWith('moegirl.org.cn'),
		};
	}

	const name = args.wiki || config.defaultWiki;
	const entry = config.wikis[name];
	if (!entry) {
		const available = Object.keys(config.wikis).join(' / ');
		throw new CliError(`未知的站点名 "${name}"，可用：${available}（配置来源：${config.source}）`);
	}
	const host = hostOf(entry.apiUrl);
	if (!host) throw new CliError(`站点 "${name}" 的 apiUrl 无效：${entry.apiUrl}`);

	return {
		name,
		envKey: normalizeKey(name),
		host,
		apiUrl: entry.apiUrl,
		entry,
		isMoegirl: name === 'zh' || name === 'cm' || host.endsWith('moegirl.org.cn'),
	};
}

/** 账号名按「站点 → 跨站通用 → 萌娘旧变量」的顺序拼出要查的环境变量名。 */
function credentialNames(site: ResolvedSite, accountKey: string, suffix: 'USERNAME' | 'PASSWORD'): string[] {
	const names = [`MW_${site.envKey}_${accountKey}_${suffix}`, `MW_${accountKey}_${suffix}`];
	if (site.isMoegirl) {
		names.push(`MOEGIRL_CLIENT_${accountKey}_${suffix}`);
		if (accountKey === 'BOT') {
			names.push(`MOEGIRL_CLIENT_${suffix}`);
		}
	}
	return names;
}

function cookieNames(site: ResolvedSite, accountKey: string): string[] {
	return [`MW_${site.envKey}_${accountKey}_COOKIE`, `MW_${site.envKey}_COOKIE`, 'MW_API_TEST_COOKIE'];
}

function firstEnv(names: string[]): { name: string; value: string } | null {
	for (const name of names) {
		const value = process.env[name];
		if (value && value.trim()) return { name, value: value.trim() };
	}
	return null;
}

function resolveCookieValue(raw: string, label: string): CookieSource {
	const trimmed = raw.trim();
	if (!trimmed.startsWith('@')) return { label, value: trimmed };

	const filePath = trimmed.slice(1).trim();
	if (!filePath) throw new CliError(`${label} 的值以 @ 开头但没有给出文件路径。`);
	const absolute = isAbsolute(filePath) ? filePath : resolve(process.cwd(), filePath);
	if (!existsSync(absolute)) throw new CliError(`${label} 指向的 cookie 文件不存在：${absolute}`);
	return { label: `${label}（文件 ${absolute}）`, value: readFileSync(absolute, 'utf8').trim() };
}

function pickCookie(args: CliArgs, site: ResolvedSite, accountKey: string): CookieSource | null {
	if (args.cookie.trim()) return resolveCookieValue(args.cookie, '--cookie');
	if (site.entry.cookie) {
		const resolved = resolveCookieValue(site.entry.cookie, `条目 ${site.name || site.host} 的 cookie`);
		if (resolved.value) return resolved;
	}
	const fromEnv = firstEnv(cookieNames(site, accountKey));
	if (!fromEnv) return null;
	return resolveCookieValue(fromEnv.value, fromEnv.name);
}

/** 把 Cookie 字符串按分号或逗号拆开，逐条放进 cookie jar。 */
function seedCookieJar(api: MediaWikiApi, cookieHeader: string, host: string): number {
	let count = 0;
	for (const part of cookieHeader.split(/[;,]/)) {
		const trimmed = part.trim();
		if (!trimmed) continue;
		const eqIdx = trimmed.indexOf('=');
		if (eqIdx <= 0) continue;
		const name = trimmed.slice(0, eqIdx).trim();
		const value = trimmed.slice(eqIdx + 1).trim();
		if (!name) continue;
		api.cookieJar.setCookie({ name, value, path: '/', domain: host }, host, '/');
		count += 1;
	}
	return count;
}

function extractByPath(obj: unknown, path: string): { value: unknown; found: boolean } {
	const parts = path.split('.');
	let current: unknown = obj;
	for (const part of parts) {
		if (current === null || current === undefined) return { value: undefined, found: false };
		if (Array.isArray(current) && /^\d+$/.test(part)) {
			current = current[Number(part)];
		} else if (typeof current === 'object' && part in (current as Record<string, unknown>)) {
			current = (current as Record<string, unknown>)[part];
		} else {
			return { value: undefined, found: false };
		}
	}
	return { value: current, found: true };
}

function formatOutput(data: unknown, raw: boolean): string {
	return raw ? JSON.stringify(data) : JSON.stringify(data, null, 2);
}

function pathMissingError(data: unknown, path: string): CliError {
	const keys = typeof data === 'object' && data !== null
		? Object.keys(data as Record<string, unknown>).join(', ')
		: 'N/A';
	return new CliError(`Path "${path}" not found. Top-level keys: ${keys}`);
}

async function clientLogin(
	api: MediaWikiApi,
	username: string,
	password: string,
	loginreturnurl: string,
): Promise<void> {
	const { data } = await api.postWithToken(
		'login',
		{
			action: 'clientlogin',
			username,
			password,
			loginreturnurl,
		},
		{
			tokenName: 'logintoken',
			retry: 15,
			noCache: true,
		} as Parameters<typeof api.postWithToken>[2],
	);

	if (!data.clientlogin) {
		throw new Error(`登录异常: 响应中缺少 clientlogin 数据 — ${JSON.stringify(data)}`);
	}
	if (data.clientlogin.status !== 'PASS') {
		throw new Error(data.clientlogin.message || '登录失败');
	}
}

function envStatusLine(names: string[]): string {
	const parts = names.map((name) => `${name}（${process.env[name] ? '已设置' : '未设置'}）`);
	const hit = names.find((name) => process.env[name]);
	return `${parts.join(' → ')}${hit ? '' : '，都没有找到'}`;
}

/** 从响应里取出 API 错误；MediaWiki 可能返回 error 对象，也可能返回 errors 数组。 */
function extractApiError(payload: unknown): { code: string; text: string } | null {
	if (!payload || typeof payload !== 'object') return null;
	const record = payload as { error?: unknown; errors?: unknown };

	if (record.error) {
		if (typeof record.error === 'string') return { code: record.error, text: record.error };
		const single = record.error as { code?: unknown; info?: unknown; text?: unknown };
		const text = single.info ?? single.text;
		return {
			code: typeof single.code === 'string' ? single.code : '',
			text: typeof text === 'string' ? text : '',
		};
	}

	if (Array.isArray(record.errors) && record.errors.length > 0) {
		const first = record.errors[0] as { code?: unknown; text?: unknown; info?: unknown };
		const text = first.text ?? first.info;
		return {
			code: typeof first.code === 'string' ? first.code : '',
			text: typeof text === 'string' ? text : '',
		};
	}

	return null;
}

function isAuthError(error: { code: string; text: string }): boolean {
	return AUTH_ERROR_CODES.has(error.code) || AUTH_ERROR_TEXT.test(error.text);
}

function authErrorHint(payload: unknown, args: CliArgs): string | null {
	const apiError = extractApiError(payload);
	if (!apiError || !isAuthError(apiError)) return null;

	const detail = apiError.code
		? `${apiError.code}${apiError.text ? `，${apiError.text}` : ''}`
		: apiError.text;
	const flags = [args.noLogin ? '--no-login' : '', args.noAuth ? '--no-auth' : ''].filter(Boolean);

	if (flags.length > 0) {
		return `该接口拒绝了本次请求（${detail}），通常是缺登录态，而本次带了 ${flags.join(' 与 ')}。去掉该参数重试。`;
	}
	return `该接口拒绝了本次请求（${detail}），通常是缺登录态。请检查账号与 cookie 的配置，或用 --show-env 查看本次读取的变量名。`;
}

function printUsage(): void {
	console.error('Usage: npx tsx mw-api-test.ts --action=<action> [options] [--key=value...]');
	console.error('');
	console.error('Required:');
	console.error('  --action=ACTION         MediaWiki API action (e.g. query, parse, edit)');
	console.error('');
	console.error('Site:');
	console.error('  --wiki=NAME             站点名，取自 wikis.json（默认 zh）');
	console.error('  --api-url=URL           直接指定 MediaWiki API 接口地址');
	console.error('  --account=NAME          账号别名，用于拼环境变量（默认 bot）');
	console.error('  --show-env              打印本次会读取的站点、账号与环境变量名，不发请求');
	console.error('');
	console.error('Authentication（默认按登录请求执行）:');
	console.error('  --cookie=STRING         Cookie 请求头的值；以 @ 开头时按文件路径读取');
	console.error('  --no-login              排障用：不登录，只发送已有的 cookie');
	console.error('  --no-auth               排障用：不登录也不发送 cookie');
	console.error('  --strict-auth           缺少账号与 cookie 时报错退出（默认继续匿名请求）');
	console.error('');
	console.error('Output:');
	console.error('  --path=PATH             Extract nested field (e.g. query.pages)');
	console.error('  --raw                   Output minified JSON');
	console.error('  --continue=N            Follow continuation up to N pages (default: 0)');
	console.error('  --from-file=PATH        Read content from local file (overrides --text)');
	console.error('');
	console.error('All other --key=value pairs are passed as API parameters.');
	console.error('Numeric values are auto-converted; use "max" for max limits.');
	console.error('');
	console.error('Edit mode: when action=edit, automatically adds:');
	console.error('  tags=Bot|AI-powered tool  bot=false');
	console.error('');
	console.error('Account env vars, in lookup order:');
	console.error('  MW_<SITE>_<ACCOUNT>_USERNAME / _PASSWORD');
	console.error('  MW_<ACCOUNT>_USERNAME / _PASSWORD');
	console.error('  MOEGIRL_CLIENT_<ACCOUNT>_USERNAME / _PASSWORD（仅 zh、cm 与 moegirl.org.cn）');
	console.error('  MOEGIRL_CLIENT_USERNAME / _PASSWORD（仅萌娘站点的 bot 账号）');
	console.error('');
	console.error('Examples:');
	console.error('  npx tsx mw-api-test.ts --show-env --wiki=zh');
	console.error('  npx tsx mw-api-test.ts --action=query --list=recentchanges --rclimit=3 --wiki=zh');
	console.error('  npx tsx mw-api-test.ts --action=parse --page=Main_Page --api-url=https://en.wikipedia.org/w/api.php');
}

async function main(): Promise<void> {
	const args = parseArgs(process.argv.slice(2));
	const config = loadWikiConfig();
	const site = resolveSite(args, config);
	const accountName = args.account || site.entry.account || 'bot';
	const accountKey = normalizeKey(accountName);

	if (args.showEnv) {
		const userNames = credentialNames(site, accountKey, 'USERNAME');
		const passNames = credentialNames(site, accountKey, 'PASSWORD');
		const cookieCandidates = cookieNames(site, accountKey);
		const cookieHit = firstEnv(cookieCandidates);

		console.log(`站点名：${site.name || '(未命名，取自 --api-url)'}`);
		console.log(`接口地址：${site.apiUrl}`);
		console.log(`账号别名：${accountName}`);
		console.log(`配置来源：${config.source}`);
		console.log(`兼容萌娘旧变量：${site.isMoegirl ? '是' : '否'}`);
		console.log(`用户名变量：${envStatusLine(userNames)}`);
		console.log(`密码变量：${envStatusLine(passNames)}`);
		console.log(`cookie 变量：${envStatusLine(cookieCandidates)}`);
		if (args.cookie) console.log('cookie 来源：--cookie（命令行已提供）');
		else if (site.entry.cookie) console.log('cookie 来源：wikis.json 条目里的 cookie');
		else if (cookieHit) console.log(`cookie 来源：${cookieHit.name}`);
		else console.log('cookie 来源：无');
		return;
	}

	if (!args.params.action) {
		printUsage();
		process.exitCode = 1;
		return;
	}

	const api = new MediaWikiApi({ baseURL: site.apiUrl });

	// For edit actions, add Bot+AI tags and bot=false
	const isEditAction = args.params.action === 'edit';
	if (isEditAction) {
		args.params.tags = 'Bot|AI-powered tool';
		args.params.bot = false;
	}

	// Read content from file if --from-file is specified
	if (args.fromFile) {
		if (!existsSync(args.fromFile)) throw new CliError(`File not found: ${args.fromFile}`);
		args.params.text = readFileSync(args.fromFile, 'utf8');
	}

	const cookieSource = args.noAuth ? null : pickCookie(args, site, accountKey);
	if (cookieSource) {
		const seeded = seedCookieJar(api, cookieSource.value, site.host);
		if (args.noLogin) {
			console.error(`[mw-api-test] --no-login：本次不登录，只带 cookie（${cookieSource.label}，${seeded} 条）。`);
		}
	}

	if (args.noAuth) {
		console.error('[mw-api-test] --no-auth：本次不登录，也不发送 cookie。');
	} else if (!args.noLogin) {
		const username = firstEnv(credentialNames(site, accountKey, 'USERNAME'));
		const password = firstEnv(credentialNames(site, accountKey, 'PASSWORD'));

		if (username && password) {
			await clientLogin(api, username.value, password.value, site.apiUrl);
		} else if (cookieSource) {
			console.error(`[mw-api-test] 已按 cookie（${cookieSource.label}）发送请求，未找到账号密码。`);
		} else if (args.strictAuth) {
			console.error('[mw-api-test] 未找到可用的账号与 cookie，且带了 --strict-auth。');
			console.error(`  用户名变量：${credentialNames(site, accountKey, 'USERNAME').join(' / ')}`);
			console.error(`  密码变量：${credentialNames(site, accountKey, 'PASSWORD').join(' / ')}`);
			console.error(`  cookie 变量：${cookieNames(site, accountKey).join(' / ')}`);
			process.exitCode = 1;
			return;
		} else {
			console.error('[mw-api-test] 未登录（匿名请求）：没有找到账号也没有 cookie，本次按匿名发送。');
			console.error(`  用户名变量：${credentialNames(site, accountKey, 'USERNAME').join(' / ')}`);
			console.error(`  密码变量：${credentialNames(site, accountKey, 'PASSWORD').join(' / ')}`);
			console.error(`  cookie 变量：${cookieNames(site, accountKey).join(' / ')}`);
		}
	}

	const payloads: unknown[] = [];
	let output: unknown;

	if (isEditAction) {
		const { data } = await api.postWithEditToken(args.params);
		payloads.push(data);
		output = data;
	} else if (args.continueLimit > 0) {
		const pages: unknown[] = [];
		let continueParams: Record<string, string> | undefined;
		let pageCount = 0;

		while (pageCount < args.continueLimit) {
			const requestParams = { ...args.params, ...continueParams };
			const { data } = await api.post(requestParams, { noCache: true } as Record<string, unknown>);
			payloads.push(data);

			let extracted: unknown = data;
			if (args.path) {
				const { value, found } = extractByPath(data, args.path);
				if (!found) throw pathMissingError(data, args.path);
				extracted = value;
			}

			pages.push(extracted);
			pageCount += 1;

			if (data.continue) {
				continueParams = data.continue;
			} else {
				break;
			}
		}

		output = pages.length === 1 ? pages[0] : { pages, total_pages: pageCount };
	} else {
		const { data } = await api.post(args.params, { noCache: true } as Record<string, unknown>);
		payloads.push(data);

		let extracted: unknown = data;
		if (args.path) {
			const { value, found } = extractByPath(data, args.path);
			if (!found) throw pathMissingError(data, args.path);
			extracted = value;
		}
		output = extracted;
	}

	console.log(formatOutput(output, args.raw));

	for (const payload of payloads) {
		const hint = authErrorHint(payload, args);
		if (hint) {
			console.error(`[mw-api-test] ${hint}`);
			break;
		}
	}
}

try {
	await main();
} catch (error) {
	if (error instanceof CliError) {
		console.error(error.message);
		process.exitCode = 1;
	} else {
		const message = error instanceof Error ? error.message : String(error);
		console.error(`API request failed: ${message}`);
		const hint = authErrorHint((error as { data?: unknown } | null)?.data, parseArgs(process.argv.slice(2)));
		if (hint) console.error(`[mw-api-test] ${hint}`);
		process.exitCode = 1;
	}
}
