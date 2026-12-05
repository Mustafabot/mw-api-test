/**
 * Minimal MediaWiki API stub for offline testing of mw-api-test.ts.
 *
 * Purpose: prove account/cookie resolution, anonymous degrade and login
 * behaviour without touching a real wiki.
 *
 * Protocol subset implemented:
 *   action=query&meta=tokens&type=login  -> logintoken
 *   action=query&meta=tokens             -> csrftoken
 *   action=clientlogin                   -> PASS/FAIL + Set-Cookie session
 *   action=query&meta=userinfo           -> named user when session valid, else anon
 *   action=edit                          -> requires valid session + csrf token
 *   anything else                        -> public payload (works anonymous)
 *
 * Every line prefixed with "STUB " goes to stdout so a harness can count
 * LOGIN_SUCCESS / LOGIN_ATTEMPT / requests.
 */
import http from 'node:http';
import { randomUUID } from 'node:crypto';

export const SESSION_COOKIE = 'stubmwSession';

export function createStubServer() {
	const state = {
		sessions: new Map(),
		loginAttempts: 0,
		loginSuccess: 0,
		requests: [],
	};

	const server = http.createServer((req, res) => {
		let bodyRaw = '';
		req.on('data', (c) => (bodyRaw += c));
		req.on('end', () => {
			const params = parseParams(req, bodyRaw);
			const action = params.action || '';
			state.requests.push({ action, params, cookie: req.headers.cookie || '' });

			const sid = readSessionId(req);
			const authedUser = sid ? state.sessions.get(sid) : undefined;

			const send = (obj, extraHeaders = {}) => {
				const payload = JSON.stringify(obj);
				res.writeHead(200, {
					'content-type': 'application/json; charset=utf-8',
					...extraHeaders,
				});
				res.end(payload);
			};

			if (action === 'clientlogin') {
				state.loginAttempts += 1;
				console.log(`STUB LOGIN_ATTEMPT user=${params.username || ''}`);
				if (params.username === 'StubBot' && params.password === 'stubpass') {
					const newSid = randomUUID();
					state.sessions.set(newSid, String(params.username));
					state.loginSuccess += 1;
					console.log(`STUB LOGIN_SUCCESS user=${params.username} sid=${newSid.slice(0, 8)}`);
					return send(
						{ clientlogin: { status: 'PASS', username: params.username } },
						{ 'set-cookie': `${SESSION_COOKIE}=${newSid}; Path=/; HttpOnly` },
					);
				}
				console.log('STUB LOGIN_FAIL');
				return send({
					clientlogin: { status: 'FAIL', message: 'Incorrect username or password entered.' },
				});
			}

			if (action === 'query' && params.meta === 'tokens') {
				const type = params.type || 'csrf';
				if (type === 'login') return send({ query: { tokens: { logintoken: 'LOGIN+\\' } } });
				return send({ query: { tokens: { csrftoken: 'CSRF+\\' } } });
			}

			if (action === 'query' && params.meta === 'userinfo') {
				if (authedUser) {
					return send({
						query: { userinfo: { id: 7, name: authedUser, groups: ['bot', 'user'] } },
					});
				}
				return send({ query: { userinfo: { id: 0, name: '127.0.0.1', anon: '' } } });
			}

			if (action === 'edit') {
				if (!authedUser) {
					return send({
						error: {
							code: 'assertuserfailed',
							info: 'The page you specified does not exist, or you are not logged in.',
						},
					});
				}
				if (params.token !== 'CSRF+\\') {
					return send({ error: { code: 'badtoken', info: 'Invalid CSRF token.' } });
				}
				return send({ edit: { result: 'Success', title: params.title || '' } });
			}

			// 模拟 Moegirl 的匿名拒绝：这里返回的是 errors 数组，不是 error 对象。
			if (action === 'query' && params.list === 'restricted') {
				return send({
					errors: [{ code: 'action-notallowed', text: 'Unauthorized API call', module: 'main' }],
					docref: 'stub',
				});
			}

			// Public fallback — reachable without any authentication.
			return send({
				batchcomplete: '',
				query: { recentchanges: [{ title: 'PublicPage', revid: 1, ns: 0 }] },
			});
		});
	});

	function readSessionId(req) {
		const raw = req.headers.cookie || '';
		for (const part of raw.split(';')) {
			const [k, ...rest] = part.trim().split('=');
			if (k === SESSION_COOKIE) return rest.join('=');
		}
		return '';
	}

	return {
		state,
		listen() {
			return new Promise((resolve) => {
				server.listen(0, '127.0.0.1', () => {
					const { port } = server.address();
					resolve(`http://127.0.0.1:${port}/api.php`);
				});
			});
		},
		/** Simulate server-side session expiry (e.g. wiki restarted / cookie aged out). */
		invalidateAllSessions() {
			state.sessions.clear();
		},
		close() {
			return new Promise((resolve) => server.close(resolve));
		},
	};
}

function parseParams(req, bodyRaw) {
	const url = new URL(req.url, 'http://127.0.0.1');
	const params = {};
	for (const [k, v] of url.searchParams) params[k] = v;
	if (!bodyRaw) return params;

	const ct = (req.headers['content-type'] || '').toLowerCase();
	if (ct.includes('json')) {
		try {
			Object.assign(params, JSON.parse(bodyRaw));
			return params;
		} catch {
			/* fall through to form parsing */
		}
	}
	if (ct.includes('multipart/form-data')) {
		// fexios (used by wiki-saikou) posts MW parameters as multipart fields.
		const re = /name="([^"]+)"\r\n\r\n([\s\S]*?)\r\n--/g;
		let m;
		while ((m = re.exec(bodyRaw)) !== null) params[m[1]] = m[2];
		return params;
	}
	for (const [k, v] of new URLSearchParams(bodyRaw)) params[k] = v;
	return params;
}
