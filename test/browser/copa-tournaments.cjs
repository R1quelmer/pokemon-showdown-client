// Real Copa HTTP handlers and AWS SDK against an isolated, conditional S3 fixture.
const assert = require('node:assert/strict');
const { createHash, randomBytes, randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');
const { serveNativeSprite } = require('./copa-sprite-assets.cjs');

const root = path.resolve(__dirname, '../../play.pokemonshowdown.com');
const serverRoot = process.env.COPA_SERVER_PATH || path.resolve(root, '../../pokemon-showdown');
const screenshots = process.env.COPA_TOURNAMENT_SCREENSHOTS || '/tmp/copa-tournament-qa';
const admin = randomBytes(32).toString('base64url');
const session = randomBytes(32).toString('base64url');
const viewerSession = randomBytes(32).toString('base64url');
const names = [
	'Aurora', 'Nereu', 'Luna', 'Vega', 'Celeste', 'Orion', 'Lirio', 'Atlas', 'Marea', 'Cael',
	'Iris', 'Dante', 'Nina', 'Sol', 'Aria', 'Zen', 'Leona', 'Noah', 'Mira', 'Kai',
];
const ids = names.map(name => name.toLowerCase());
const badges = ['Kanto', 'Johto', 'Hoenn', 'Sinnoh', 'Unova', 'Kalos', 'Alola', 'Galar', 'Hisui', 'Paldea'];
const colors = ['#73e3fc', '#fbd577', '#8cf0bd', '#ffaacf', '#d0baff'];
const registry = {
	version: 1, grants: {}, recoveries: {},
	accounts: Object.fromEntries(names.map((name, index) => [ids[index], {
		name, password: 'fixture', registeredAt: '2026-11-24T03:00:00.000Z',
		nicknameColor: name === 'Luna' ? undefined : colors[index % 5],
		badges: name === 'Aurora' || name === 'Luna' ? badges : undefined,
	}])),
	sessions: {
		[createHash('sha256').update(session).digest('hex')]: { id: ids[0], expires: Date.now() + 3600000 },
		[createHash('sha256').update(viewerSession).digest('hex')]: { id: ids[1], expires: Date.now() + 3600000 },
	},
};
const objects = new Map();
const reads = new Map();
const hash = bytes => '"' + createHash('sha256').update(bytes).digest('hex') + '"';
const registryKey = '/fixture/copa-accounts/v1/registry.json';
const catalogKey = '/fixture/copa-tournaments/v1/catalog.json';
objects.set(registryKey, Buffer.from(JSON.stringify(registry)));
const direct = Array.from({ length: 10 }, (_, index) => ({
	players: index === 9 ? ['', ''] : ids.slice(index * 2, index * 2 + 2),
	score: index < 8 ? [3, 1] : [null, null],
	balance: index < 8 ? [8 - index, index - 8] : [null, null],
	winner: index < 8 ? ids[index * 2] : '',
}));
const emptyMatch = () => ({ players: ['', ''], score: [null, null], winner: '' });
const draft = {
	id: '', revision: '', name: 'Copa Rinha II', season: 'Segunda temporada',
	startsAt: '2026-12-05T23:00:00.000Z', status: 'active', direct,
	qualified: ids.filter((id, index) => index < 16 && index % 2 === 0),
	tieOrder: [], tiebreak: '', bracket: Array.from({ length: 7 }, emptyMatch),
};

function listen(server) {
	return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`)));
}

async function main() {
	let rejectProfilePhoto = false;
	const s3 = http.createServer(async (req, res) => {
		const url = new URL(req.url, 'http://localhost');
		const key = url.pathname;
		if (req.method === 'GET' && url.searchParams.get('list-type') === '2') {
			return res.writeHead(200, { 'Content-Type': 'application/xml' })
				.end('<ListBucketResult><IsTruncated>false</IsTruncated></ListBucketResult>');
		}
		const old = objects.get(key);
		assert.match(req.headers.authorization, /^AWS4-HMAC-SHA256 /);
		if (req.method === 'GET') {
			reads.set(key, (reads.get(key) || 0) + 1);
			return old ? res.writeHead(200, { ETag: hash(old), 'Content-Length': old.length }).end(old) :
				res.writeHead(404, { 'Content-Type': 'application/xml' }).end('<Error><Code>NoSuchKey</Code></Error>');
		}
		if (req.method === 'DELETE') {
			objects.delete(key);
			return res.writeHead(204).end();
		}
		assert.equal(req.method, 'PUT');
		const chunks = [];
		for await (const chunk of req) chunks.push(chunk);
		const current = objects.get(key);
		if (req.headers['if-none-match'] === '*' && current ||
			req.headers['if-match'] && (!current || req.headers['if-match'] !== hash(current))) {
			return res.writeHead(412).end();
		}
		if (rejectProfilePhoto && key.includes('/photos/')) {
			return res.writeHead(403, { 'Content-Type': 'application/xml' }).end('<Error><Code>AccessDenied</Code></Error>');
		}
		objects.set(key, Buffer.concat(chunks));
		res.writeHead(200).end();
	});
	let browser, web;
	try {
		Object.assign(process.env, {
			R2_ENDPOINT: await listen(s3), R2_BUCKET: 'fixture',
			R2_ACCESS_KEY_ID: 'fixture', R2_SECRET_ACCESS_KEY: 'fixture', COPA_RINHA_ADMIN_KEY: admin,
		});
		delete process.env.RENDER;
		global.Config = { copaRinhaSingleFormat: true };
		const activeAvatarUpdates = [];
		const activeUser = { connected: true, connections: [{ hasCopaSession: user => user === activeUser }],
			update() { activeAvatarUpdates.push(this.avatar); } };
		global.Users = {
			getExact: id => id === 'aurora' && activeUser.connected ? activeUser : undefined,
			connections: new Map(),
			isTrusted: () => false,
			Avatars: { canUse: (_id, avatar) => ['marnie', 'oguri-cap'].includes(avatar) ? avatar : null },
		};
		activeUser.games = new Set();
		const accountModule = path.join(serverRoot, 'dist/server/copa-accounts.js');
		web = http.createServer(async (req, res) => {
			// Reload both modules when testing a new service instance, retaining the S3 fixture.
			if (require(accountModule).handleAccountRequest(req, res)) return;
			const file = path.resolve(root, '.' + new URL(req.url, 'http://localhost').pathname);
			if (!file.startsWith(root + path.sep)) return res.writeHead(403).end();
			try {
				const contentTypes = {
					'.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png',
					'.jpg': 'image/jpeg', '.json': 'application/json', '.woff2': 'font/woff2',
				};
				const assets = await fs.readFile(file);
				res.writeHead(200, { 'Content-Type': contentTypes[path.extname(file)] || 'application/octet-stream' }).end(assets);
			} catch {
				res.writeHead(404).end();
			}
		});
		const origin = await listen(web);
		const apiPath = '/copa-rinha/accounts/';
		const post = (action, payload, token) => fetch(origin + apiPath + action, {
			method: 'POST', headers: {
				Origin: origin, 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}),
			}, body: JSON.stringify(payload),
		});
		const get = name => fetch(origin + apiPath + name, { headers: { Origin: origin } });
		const save = entry => post('admin', { action: 'save-tournament', tournament: entry }, admin);
		assert.equal((await post('admin', { action: 'save-tournament', tournament: draft, name: 'Aurora' })).status, 403);
		assert.equal((await post('admin', { action: 'save-tournament', tournament: draft }, session)).status, 403);
		assert.equal((await post('photo', { photo: null }, admin)).status, 401);
		assert.equal((await post('photo', { photo: 'data:image/jpeg;base64,dGVzdA==' }, session)).status, 400);
		const invalid = structuredClone(draft);
		invalid.direct[9].players[0] = 'unregistered';
		assert.equal((await save(invalid)).status, 400);
		const create = await save(draft);
		assert.equal(create.status, 200);
		const first = await create.json();
		assert.equal((await get('tournaments')).status, 200);
		await Promise.all(Array.from({ length: 8 }, () => get('tournaments')));
		assert.equal(reads.get(catalogKey), 3);

		browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
			args: ['--no-sandbox'] });
		await fs.mkdir(screenshots, { recursive: true });
		async function pageAt(width, name, token) {
			const context = await browser.newContext({ viewport: { width, height: width < 650 ? 1080 : 1180 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: width < 650 });
			const page = await context.newPage();
			const errors = [];
			page.on('pageerror', error => errors.push(error.message));
			await page.addInitScript(({ name, token }) => {
				window.Worker = undefined;
				localStorage.setItem('copa-rinha:account-session:v1', JSON.stringify({
					name, token, expires: Date.now() + 3600000,
				}));
			}, { name, token });
			await page.routeWebSocket(/^wss:\/\/copa-rinha-showdown\.onrender\.com(?::443)?\/showdown\/websocket$/, ws => {
				ws.send(`|formats|,1|Copa Rinha|[Gen 9] Copa Rinha II,e\n|updateuser| ${name}|1|1`);
				ws.onMessage(async raw => {
					if (String(raw).trim() === '|/cmd copaavatars') {
						const names = await require(accountModule).copaAccounts.catalogAvatarNames();
						ws.send('|queryresponse|copaavatars|' + JSON.stringify(['marnie', 'oguri-cap', ...names]));
					}
				});
			});
			await page.route('**/*', async route => {
				const url = new URL(route.request().url());
				if (url.pathname === '/config/config.js') return route.fulfill({
					contentType: 'text/javascript',
					body: "var Config={routes:{client:'play.pokemonshowdown.com'},customcolors:{},whitelist:[]};",
				});
				if (await serveNativeSprite(route)) return;
				return url.origin === origin ? route.continue() : route.abort();
			});
			await page.route(/^https:\/\/copa-rinha-showdown\.onrender\.com\/(copa-rinha\/accounts\/|avatars\/)/, async route => {
				const url = new URL(route.request().url());
				const response = await route.fetch({ url: origin + url.pathname + url.search,
					headers: { ...route.request().headers(), Origin: origin } });
				await route.fulfill({ response });
			});
			await page.goto(origin + '/testclient-new.html?~~copa-rinha-showdown.onrender.com:443&copa-rinha=1');
			await page.waitForFunction(() => window.PS?.connection?.connected && PS.user.named);
			const shortcuts = await page.locator('#room- .menugroup a').evaluateAll(links => {
				return Object.fromEntries(links.filter(link =>
					['teambuilder', 'copatorneios', 'copamembers'].includes(link.getAttribute('href'))).map(link => {
					const css = getComputedStyle(link);
					const { width, height, top } = link.getBoundingClientRect();
					return [link.getAttribute('href'), {
						top, style: [width, height, css.background, css.border, css.borderRadius, css.font, css.padding],
					}];
				}));
			});
			assert.deepEqual(shortcuts.copatorneios.style, shortcuts.teambuilder.style);
			assert.deepEqual(shortcuts.copatorneios.style, shortcuts.copamembers.style);
			assert(shortcuts.copatorneios.top > shortcuts.teambuilder.top);
			await page.locator('#room- a[href="copatorneios"]').click();
			await page.getByRole('heading', { name: 'Confronto direto' }).waitFor();
			const alignment = await page.locator('.copa-tournament-standings tbody tr').first().evaluate(row => {
				const cell = row.cells[0];
				const photo = cell.querySelector('img').getBoundingClientRect();
				const name = cell.querySelector('a span');
				return {
					inset: photo.left - cell.getBoundingClientRect().left,
					gap: name.getBoundingClientRect().left - photo.right,
					ratio: photo.width / photo.height,
					alignments: [...row.cells].map(cell => getComputedStyle(cell).textAlign),
				};
			});
			assert(alignment.inset < 12);
			assert(alignment.gap >= 0 && alignment.gap <= 8);
			assert(Math.abs(alignment.ratio - 2.5) < 0.01);
			assert.deepEqual(alignment.alignments, ['left', 'center', 'center']);
			return { page, errors };
		}
		const { page, errors } = await pageAt(1440, 'Aurora', session);
		const viewer = await pageAt(390, 'Nereu', viewerSession);
		async function assertNicknameColors(table, auroraColor = colors[0]) {
			for (const [id, custom] of [['aurora', auroraColor], ['luna', null]]) {
				const link = page.locator(`${table} a[href="copatrainer-${id}"]`).first();
				await link.waitFor();
				const expected = await page.evaluate(({ id, custom }) => {
					const reference = document.createElement('span');
					reference.style.color = custom ?? BattleLog.usernameColor(id);
					return reference.style.color;
				}, { id, custom });
				assert.equal(await link.evaluate(el => getComputedStyle(el).color), expected);
			}
		}
		await assertNicknameColors('.copa-tournament-direct');
		await assertNicknameColors('.copa-tournament-standings');
		assert.equal(await viewer.page.getByRole('button', { name: 'Editar campeonato' }).count(), 0);
		assert.equal(await page.locator('.copa-tournament-direct > div').count(), 10);
		assert.equal(await page.locator('.copa-tournament-standings tr.qualified').count(), 8);
		assert(await viewer.page.locator('#room-copatorneios').evaluate(el => el.scrollWidth <= el.clientWidth));
		await page.locator('.copa-tournament-direct a[href="copatrainer-aurora"]').click();
		await page.getByRole('heading', { name: 'Aurora' }).waitFor();
		const openHistory = async target => {
			await target.getByRole('button', { name: 'Legado', exact: true }).click();
			await target.getByRole('heading', { name: 'Legado', exact: true }).waitFor();
		};
		await openHistory(page);
		await page.getByText('Nenhuma campanha registrada.').waitFor();
		assert.equal((await post('edit-campaign-history', { name: 'Aurora', action: 'save' }, viewerSession)).status, 403);
		assert.equal((await post('edit-campaign-history', { name: 'Aurora', action: 'save' }, admin)).status, 401);
		assert.equal(await page.getByRole('button', { name: 'Adicionar campanha' }).count(), 0);
		await page.getByRole('button', { name: 'Editar campanhas' }).click();
		await page.getByRole('button', { name: 'Adicionar campanha' }).click();
		const editor = page.locator('.copa-history-editor');
		await editor.locator('select').selectOption('legendsza');
		const slot = editor.getByRole('group', { name: 'Vaga 1' });
		await slot.getByLabel('Espécie ou forma').fill('Rotom-Wash');
		await slot.getByLabel('Apelido').fill('Faísca');
		await slot.getByLabel('Shiny').check();
		for (const [index, name] of ['Sylveon', 'Clefairy', 'Greninja', 'Kingambit', 'Landorus-Therian'].entries()) {
			await editor.getByRole('group', { name: `Vaga ${index + 2}` }).getByLabel('Espécie ou forma').fill(name);
		}
		assert.equal(await page.getByRole('dialog', { name: 'Enquadrar sprite' }).count(), 0);
		await slot.getByRole('button', { name: 'Editar recorte da vaga 1' }).click();
		const crop = page.getByRole('dialog', { name: 'Enquadrar sprite' });
		const frame = crop.locator('.copa-history-crop-frame');
		const box = await frame.boundingBox();
		assert(Math.abs(box.width / box.height - 5 / 3) < 0.01);
		assert.equal(await crop.locator('input[type=range]').count(), 0);
		await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
		await page.mouse.wheel(0, -200);
		await page.mouse.down();
		await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.55);
		await page.mouse.up();
		const transform = () => frame.locator('img').evaluate(img => img.style.transform);
		assert.notEqual(await transform(), 'translate(0%, 0%) scale(1)');
		await crop.getByRole('button', { name: 'Restaurar recorte' }).click();
		assert.equal(await transform(), 'translate(0%, 0%) scale(1)');
		const devtools = await page.context().newCDPSession(page);
		await devtools.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 2 });
		const touch = (type, spread) => devtools.send('Input.dispatchTouchEvent', {
			type, touchPoints: type === 'touchEnd' ? [] : [-1, 1].map((direction, id) => ({
				x: box.x + box.width / 2 + spread * direction, y: box.y + box.height / 2, id,
			})),
		});
		await touch('touchStart', 20);
		await touch('touchMove', 52);
		await touch('touchEnd');
		await devtools.send('Emulation.setTouchEmulationEnabled', { enabled: false });
		assert.match(await transform(), /scale\([2-4]/);
		await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
		await page.mouse.wheel(0, 260);
		await page.waitForFunction(() => {
			const style = document.querySelector('.copa-history-crop-frame img')?.style.transform || '';
			const zoom = Number(/scale\(([0-9.]+)\)/.exec(style)?.[1]);
			return zoom > 1 && zoom < 2;
		});
		await page.screenshot({ path: path.join(screenshots, 'historico-recorte.png') });
		await crop.getByRole('button', { name: 'Confirmar recorte' }).click();
		await editor.getByRole('button', { name: 'Salvar campanha' }).click();
		const history = page.locator('.copa-campaign-history');
		await history.getByText('Pokémon Legends: Z-A', { exact: true }).waitFor();
		let stored = (await (await post('campaign-history', { name: 'Aurora' })).json()).campaigns;
		assert(stored[0].team[0].crop.zoom > 1);
		assert(stored[0].team.every(Boolean));
		assert.equal(stored[0].team[0].species, 'rotomwash');
		assert.equal(stored[0].team[0].nickname, 'Faísca');
		const campaignKey = [...objects.keys()].find(key => key.includes('/private/campaigns/v1/'));
		assert(campaignKey && !objects.get(campaignKey).toString().includes('data:image'));

		await history.getByRole('button', { name: 'Editar', exact: true }).click();
		await slot.getByLabel('Apelido').fill('Tomada');
		await editor.locator('input[type=date]').fill('2026-11-30');
		await slot.getByRole('button', { name: 'Editar recorte da vaga 1' }).click();
		await crop.getByRole('button', { name: 'Restaurar recorte' }).click();
		await crop.getByRole('button', { name: 'Cancelar recorte' }).click();
		await editor.getByRole('button', { name: 'Salvar campanha' }).click();
		await history.getByText('Tomada', { exact: true }).waitFor();
		const secondDraft = {
			id: randomUUID(), revision: '', game: 'legendsza', date: '', team: stored[0].team,
		};
		const addCampaign = campaign => post('edit-campaign-history', { name: 'Aurora', action: 'save', campaign }, session);
		assert.equal((await addCampaign(secondDraft)).status, 200);
		assert.equal((await addCampaign(secondDraft)).status, 200);
		assert.equal((await addCampaign({ ...secondDraft, id: randomUUID(), game: 'red' })).status, 200);
		assert.equal((await addCampaign({ ...secondDraft, id: randomUUID(), date: '2026-11-31' })).status, 400);
		stored = (await (await post('campaign-history', { name: 'Aurora' })).json()).campaigns;
		assert.equal(stored.length, 3);
		assert.equal(stored.find(item => item.number === 1 && item.game === 'legendsza').team[0].crop.zoom,
			stored.find(item => item.number === 2).team[0].crop.zoom);

		await viewer.page.locator('.copa-tournament-direct a[href="copatrainer-aurora"]').click();
		await openHistory(viewer.page);
		const publicHistory = viewer.page.locator('.copa-campaign-history');
		await publicHistory.getByText('Tomada', { exact: true }).waitFor();
		assert.equal(await publicHistory.locator('tr').first().locator('th').textContent(), 'Pokémon Red');
		assert.equal(await publicHistory.getByRole('button', { name: 'Editar', exact: true }).count(), 0);
		assert.equal(await publicHistory.getByRole('button', { name: 'Adicionar campanha' }).count(), 0);
		assert.equal(await publicHistory.getByRole('button', { name: 'Editar campanhas' }).count(), 0);
		assert.equal(await publicHistory.locator('tr').first().locator('.copa-history-card').count(), 6);
		const dimensions = await publicHistory.locator('tr').first().locator('.copa-history-card').evaluateAll(cards =>
			cards.map(card => {
				const { width, height } = card.getBoundingClientRect();
				const frame = card.querySelector('.copa-history-frame').getBoundingClientRect();
				return { width, height, ratio: frame.width / frame.height };
			}));
		dimensions.forEach(card => {
			assert(Math.abs(card.width - dimensions[0].width) < 1);
			assert(Math.abs(card.height - dimensions[0].height) < 1);
			assert(Math.abs(card.ratio - 5 / 3) < 0.03);
		});
		await publicHistory.locator('tr').first().locator('img').evaluateAll(imgs => Promise.all(imgs.map(img => img.decode())));
		const scrollArea = publicHistory.getByRole('region', { name: 'Campanhas' });
		assert(await scrollArea.evaluate(el => el.scrollWidth > el.clientWidth));
		await scrollArea.evaluate(el => { el.scrollLeft = el.scrollWidth; });
		await scrollArea.getByText('Landorus-Therian', { exact: true }).first().waitFor();
		await scrollArea.evaluate(el => { el.scrollLeft = 0; });
		await viewer.page.screenshot({ path: path.join(screenshots, 'historico-celular.png') });
		await viewer.page.getByRole('button', { name: 'Fechar perfil' }).click();

		await page.getByRole('button', { name: 'Visão geral', exact: true }).click();
		await openHistory(page);
		await history.getByText('Pokémon Legends: Z-A #2').waitFor();
		const assertCleanHistory = async () => {
			for (const name of ['Editar', 'Excluir', 'Adicionar campanha', 'Concluir edição']) {
				assert.equal(await history.getByRole('button', { name, exact: true }).count(), 0);
			}
		};
		await assertCleanHistory();
		await page.screenshot({ path: path.join(screenshots, 'historico-desktop.png') });
		await history.getByRole('button', { name: 'Editar campanhas' }).click();
		await history.getByRole('button', { name: 'Concluir edição' }).click();
		await assertCleanHistory();
		assert.deepEqual((await (await post('campaign-history', { name: 'Aurora' })).json()).campaigns, stored);
		await history.getByRole('button', { name: 'Editar campanhas' }).click();
		page.once('dialog', dialog => dialog.accept());
		await history.locator('tr').filter({ hasText: 'Pokémon Legends: Z-A #2' }).getByRole('button', { name: 'Excluir' }).click();
		await history.getByText('Pokémon Legends: Z-A #2', { exact: true }).waitFor({ state: 'detached' });
		assert.equal((await (await post('campaign-history', { name: 'Aurora' })).json()).campaigns.length, 2);
		await history.getByRole('button', { name: 'Concluir edição' }).click();
		await assertCleanHistory();
		await page.getByRole('button', { name: 'Insígnias', exact: true }).click();

		await page.getByRole('button', { name: 'Editar perfil' }).click();
		const file = path.join(root, 'assets/copa-rinha/avatars/oguri-cap.png');
		const profileEditor = page.locator('.copa-trainer-editor');
		const photoDialog = page.getByRole('dialog', { name: 'Enquadrar foto de torneio' });
		const choosePhoto = async () => {
			await profileEditor.getByLabel('Escolher foto').setInputFiles(file);
			await photoDialog.locator('.copa-history-crop-frame').press('+');
			await photoDialog.getByRole('button', { name: 'Confirmar recorte' }).click();
			await profileEditor.getByAltText('Prévia da foto de torneio').waitFor();
		};
		const saveProfile = async () => {
			await profileEditor.getByRole('button', { name: 'Salvar perfil' }).click();
			await profileEditor.waitFor({ state: 'hidden' });
		};
		const account = () => JSON.parse(objects.get(registryKey)).accounts.aurora;
		const setBanner = async () => {
			await profileEditor.getByLabel('Escolher fundo').setInputFiles(file);
			await page.getByRole('dialog', { name: 'Enquadrar fundo do cabeçalho' })
				.getByRole('button', { name: 'Confirmar recorte' }).click();
			const preview = page.getByLabel('Prévia do cabeçalho');
			assert.match(await preview.evaluate(el => el.style.backgroundImage), /linear-gradient.*data:image/);
		};
		const chooseCosmetics = async () => {
			const avatar = profileEditor.getByRole('region', { name: 'Avatar', exact: true });
			await avatar.getByRole('button', { name: 'Escolher avatar' }).click();
			await avatar.getByLabel('Pesquisar avatar').fill('marn');
			await avatar.getByRole('button', { name: 'marnie', exact: true }).click();
			const partner = profileEditor.getByRole('region', { name: 'Pokémon parceiro' });
			await partner.getByLabel('Espécie ou forma').fill('Scolipede-Mega');
			await partner.getByLabel('Shiny').check();
			await partner.getByRole('button', { name: 'Redimensionar parceiro' }).click();
			const slider = partner.getByRole('slider');
			const sprite = partner.locator('.copa-partner-sprite');
			await slider.fill('50');
			await sprite.locator('img').evaluate(img => img.decode());
			await page.waitForFunction(() => document.querySelector('.copa-editor-duo .copa-partner-sprite').dataset.profileTight);
			const small = (await sprite.boundingBox()).height;
			const trainerBefore = (await partner.locator('.copa-online-avatar').boundingBox()).height;
			await slider.fill('150');
			await page.waitForFunction(() => document.querySelector('.copa-editor-duo .copa-partner-sprite').dataset.profileTight);
			const large = (await sprite.boundingBox()).height;
			assert(Math.abs(large / small - 3) < 0.03);
			assert.equal((await partner.locator('.copa-online-avatar').boundingBox()).height, trainerBefore);
			await partner.getByRole('button', { name: 'Restaurar tamanho automático' }).click();
			assert.equal(await slider.inputValue(), '100');
			await slider.fill('140');
			const box = await sprite.boundingBox();
			await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
			await page.mouse.down();
			await page.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2 - 120, { steps: 4 });
			await page.mouse.up();
			const offset = () => sprite.evaluate(el => getComputedStyle(el).translate);
			assert.equal(await offset(), '16px -16px');
			await slider.fill('120');
			assert.equal(await offset(), '16px -16px');
			await partner.getByRole('button', { name: 'Restaurar posição' }).click();
			assert.equal(await offset(), '0px');
			await slider.fill('140');
			const resetBox = await sprite.boundingBox();
			await page.mouse.move(resetBox.x + resetBox.width / 2, resetBox.y + resetBox.height / 2);
			await page.mouse.down();
			await page.mouse.move(resetBox.x + resetBox.width / 2 + 12, resetBox.y + resetBox.height / 2 - 8);
			await page.mouse.up();
			assert.equal(await offset(), '12px -8px');
			await profileEditor.getByLabel('HEX').fill('#8CF0BD');
		};
		const cosmeticsAreUnchanged = () => {
			assert.equal(account().avatar, undefined);
			assert.equal(account().partner, undefined);
			assert.equal(account().nicknameColor, colors[0]);
			assert.deepEqual(activeAvatarUpdates, []);
		};
		await chooseCosmetics();
		await choosePhoto();
		await setBanner();
		await profileEditor.getByLabel('Biografia').fill('Rascunho para descartar');
		assert.equal(account().photoVersion, undefined);
		assert.equal(account().trainerCard, undefined);
		cosmeticsAreUnchanged();
		await profileEditor.getByRole('button', { name: 'Cancelar', exact: true }).click();
		await profileEditor.waitFor({ state: 'hidden' });
		await page.getByRole('button', { name: 'Editar perfil' }).click();
		assert.equal(await profileEditor.getByLabel('Biografia').inputValue(), '');
		assert.equal(await profileEditor.getByAltText('Prévia da foto de torneio').count(), 0);
		assert.equal(await profileEditor.getByLabel('Espécie ou forma').inputValue(), '');
		assert.equal(await profileEditor.getByLabel('HEX').inputValue(), colors[0]);
		await chooseCosmetics();
		await choosePhoto();
		await setBanner();
		await profileEditor.getByLabel('Biografia').fill('Perfil salvo junto com as imagens');
		rejectProfilePhoto = true;
		await profileEditor.getByRole('button', { name: 'Salvar perfil' }).click();
		await profileEditor.getByRole('alert').waitFor();
		assert.equal(account().trainerCard, undefined);
		assert.equal(account().photoVersion, undefined);
		cosmeticsAreUnchanged();
		assert.equal(await profileEditor.getByLabel('Biografia').inputValue(), 'Perfil salvo junto com as imagens');
		rejectProfilePhoto = false;
		await saveProfile();
		assert.equal(account().trainerCard.bio, 'Perfil salvo junto com as imagens');
		assert.equal(account().avatar, 'marnie');
		assert.deepEqual(account().partner, { species: 'scolipedemega', shiny: true, scale: 140, x: 12, y: -8 });
		assert.equal(account().nicknameColor, '#8cf0bd');
		assert.deepEqual(activeAvatarUpdates, ['marnie']);
		await page.locator('.copa-trainer-duo [data-manual-scale="140"]').waitFor();
		for (const invalid of [{ avatar: 'avatar-restrito' }, { partner: { species: 'scolipedemega', shiny: true, scale: 151 } }]) {
			assert.equal((await post('save-profile', { card: { bio: 'Inválida', banner: '' }, ...invalid }, session)).status, 400);
			assert.equal(account().trainerCard.bio, 'Perfil salvo junto com as imagens');
		}
		assert.match(account().trainerCard.banner, /^data:image\/jpeg;base64,/);
		const version = JSON.parse(objects.get(registryKey)).accounts.aurora.photoVersion;
		const uploaded = await get(`photos/aurora.jpg?v=${version}`);
		assert.equal(uploaded.status, 200);
		assert.equal(uploaded.headers.get('content-type'), 'image/jpeg');
		assert((await uploaded.arrayBuffer()).byteLength <= 128 * 1024);
		await page.evaluate(() => { PS.closePopupsAbove(null); PS.join('copatorneios'); });
		const photo = page.locator('.copa-tournament-direct a[href="copatrainer-aurora"] img');
		await page.waitForFunction(() => {
			const img = document.querySelector('.copa-tournament-direct a[href="copatrainer-aurora"] img');
			return img?.naturalWidth === 600 && img.naturalHeight === 240;
		});
		assert.equal(await photo.evaluate(el => el.classList.contains('fallback')), false);
		const photoPath = `/copa-rinha/accounts/photos/aurora.jpg?v=${version}`;
		assert((await page.locator('.copa-tournament-standings a[href="copatrainer-aurora"] img')
			.getAttribute('src')).endsWith(photoPath));
		await page.locator('.copa-tournament-direct a[href="copatrainer-aurora"]').click();
		const publicCard = page.locator('#room-copatrainer-aurora .copa-trainer');
		await publicCard.locator('.copa-trainer-header + .copa-trainer-dream').waitFor();
		assert(await publicCard.evaluate(el => el.classList.contains('copa-trainer-gold')));
		assert.equal(await publicCard.locator('.copa-tournament-photo').count(), 0);
		await page.getByRole('button', { name: 'Fechar perfil' }).click();

		await page.screenshot({ path: path.join(screenshots, 'confronto-direto-desktop.png') });
		await viewer.page.screenshot({ path: path.join(screenshots, 'confronto-direto-celular.png') });
		const standings = page.locator('.copa-tournament-standings tbody');
		assert.deepEqual((await standings.getByRole('link').allTextContents()).slice(0, 3), ['Aurora', 'Luna', 'Celeste']);
		await page.locator('.copa-tournament-standings').scrollIntoViewIfNeeded();
		await page.screenshot({ path: path.join(screenshots, 'classificacao-geral.png') });
		await page.getByText('Administração', { exact: true }).click();
		await page.getByLabel('Chave administrativa').fill(admin);
		await page.getByRole('button', { name: 'Entrar', exact: true }).click();
		await page.getByRole('button', { name: 'Editar campeonato' }).click();
		await page.locator('.copa-tournament-editor').scrollIntoViewIfNeeded();
		assert.equal(await page.getByLabel('Participante 1', { exact: true }).first().inputValue(), 'aurora');
		assert.equal(await page.locator('#room-copatorneios').evaluate(el => el.clientWidth), 1440);
		await page.screenshot({ path: path.join(screenshots, 'editor-administrativo.png') });
		const match = page.getByRole('group', { name: 'Confronto 1', exact: true });
		await match.getByLabel('Placar').first().fill('4');
		await match.getByLabel('Saldo').first().fill('7');
		const empty = page.getByRole('group', { name: 'Confronto 10', exact: true });
		await empty.getByLabel('Participante 1', { exact: true }).selectOption('mira');
		await empty.getByLabel('Participante 2', { exact: true }).selectOption('kai');
		await page.getByRole('button', { name: 'Classificação', exact: true }).click();
		await page.getByLabel('Critério de desempate').fill('Ordem definida pela organização');
		const luna = page.locator('.copa-tournament-seed').filter({ has: page.getByText('Luna', { exact: true }) });
		await luna.locator('select').selectOption('1');
		const aurora = page.locator('.copa-tournament-seed').filter({ has: page.getByText('Aurora', { exact: true }) });
		await aurora.locator('select').selectOption('2');
		await page.getByRole('button', { name: 'Mata-mata', exact: true }).click();
		page.once('dialog', dialog => dialog.accept());
		await page.getByRole('button', { name: 'Importar classificados' }).click();
		await page.getByRole('button', { name: 'Salvar campeonato' }).click();
		await page.getByText('Campeonato salvo.', { exact: true }).waitFor();
		await viewer.page.waitForFunction(() => document.querySelector('.copa-tournament-direct strong')?.textContent === '4');
		assert.equal((await save(first)).status, 409);
		const load = async () => (await (await get('tournaments')).json()).tournaments[0];
		let tournament = await load();
		assert.equal(tournament.bracket[0].players[0], 'aurora');
		assert.deepEqual(tournament.tieOrder, ['luna', 'aurora']);
		assert.deepEqual((await standings.getByRole('link').allTextContents()).slice(0, 3), ['Luna', 'Aurora', 'Celeste']);
		assert.deepEqual(tournament.direct[9].players, ['mira', 'kai']);
		for (const [start, stop] of [[0, 4], [4, 6], [6, 7]]) {
			tournament.bracket.slice(start, stop).forEach(match => {
				match.score = [3, 1];
				match.winner = match.players[0];
			});
			const result = await save(tournament);
			assert.equal(result.status, 200, await result.clone().text());
			tournament = await result.json();
		}
		assert.equal(tournament.bracket[6].winner, 'aurora');
		await page.getByRole('button', { name: 'Mata-mata', exact: true }).click();
		await page.locator('.copa-tournament-champion').getByRole('link', { name: 'Aurora' }).waitFor();
		await assertNicknameColors('.copa-tournament-bracket', '#8cf0bd');
		assert((await page.locator('.copa-tournament-bracket a[href="copatrainer-aurora"] img')
			.first().getAttribute('src')).endsWith(photoPath));
		await page.locator('.copa-tournament-header').scrollIntoViewIfNeeded();
		await page.screenshot({ path: path.join(screenshots, 'mata-mata-desktop.png') });
		await viewer.page.getByRole('button', { name: 'Mata-mata', exact: true }).click();
		await viewer.page.locator('.copa-tournament-champion').getByRole('link', { name: 'Aurora' }).waitFor();
		assert(await viewer.page.locator('#room-copatorneios').evaluate(el => el.scrollWidth <= el.clientWidth));
		await viewer.page.setViewportSize({ width: 390, height: 1580 });
		await viewer.page.locator('.copa-tournament-header').scrollIntoViewIfNeeded();
		await viewer.page.screenshot({ path: path.join(screenshots, 'mata-mata-celular.png') });
		tournament.bracket[0].winner = tournament.bracket[0].players[1];
		tournament.bracket[0].score = [1, 3];
		const correction = await save(tournament);
		assert.equal(correction.status, 200);
		tournament = await correction.json();
		assert.deepEqual(tournament.bracket[4].score, [null, null]);
		assert.equal(tournament.bracket[6].winner, '');
		assert.equal(tournament.bracket[6].players[0], '');
		tournament.status = 'closed';
		assert.equal((await save(tournament)).status, 200);
		delete require.cache[require.resolve(accountModule)];
		delete require.cache[require.resolve(path.join(serverRoot, 'dist/server/copa-tournaments.js'))];
		const restored = await load();
		assert.equal((await (await post('campaign-history', { name: 'Aurora' })).json()).campaigns.length, 2);
		assert.equal(restored.status, 'closed');
		assert.deepEqual(restored.bracket, tournament.bracket);
		assert.equal(restored.direct[0].score[0], 4);
		assert.deepEqual(restored.tieOrder, ['luna', 'aurora']);
		const restoredPhoto = await get(`photos/aurora.jpg?v=${version}`);
		assert.equal(restoredPhoto.status, 200);
		const fresh = (await (await post('trainer', { name: 'Aurora' }, viewerSession)).json()).trainer;
		assert.equal(fresh.avatar, 'marnie');
		assert.deepEqual([fresh.partner.scale, fresh.partner.x, fresh.partner.y], [140, 12, -8]);
		assert.equal(fresh.nicknameColor, '#8cf0bd');
		assert.deepEqual(Buffer.from(await restoredPhoto.arrayBuffer()),
			objects.get(`/fixture/copa-tournaments/v1/photos/aurora/${version}.jpg`));
		assert(objects.has(catalogKey));
		await page.evaluate(() => { PS.join('copatrainer-aurora'); });
		await page.getByRole('button', { name: 'Editar perfil' }).click();
		assert.equal(await profileEditor.getByLabel('Biografia').inputValue(), 'Perfil salvo junto com as imagens');
		const storedPhoto = profileEditor.getByRole('region', { name: 'Foto de torneio' });
		await storedPhoto.getByRole('button', { name: 'Editar enquadramento' }).click();
		await photoDialog.getByRole('button', { name: 'Cancelar recorte' }).click();
		await profileEditor.getByRole('button', { name: 'Remover foto' }).click();
		await profileEditor.getByRole('button', { name: 'Restaurar azul-marinho' }).click();
		assert.equal(account().photoVersion, version);
		assert.match(account().trainerCard.banner, /^data:image\/jpeg;base64,/);
		await saveProfile();
		assert.equal(account().trainerCard.banner, '');
		assert.equal((await get(`photos/aurora.jpg?v=${version}`)).status, 404);
		assert(![...objects.keys()].some(key => key.endsWith(`${version}.jpg`)));
		await page.getByRole('button', { name: 'Editar perfil' }).click();
		await choosePhoto();
		await saveProfile();
		const photoVersion = JSON.parse(objects.get(registryKey)).accounts.aurora.photoVersion;
		activeUser.connected = false;
		await page.goto(origin + '/copa-admin.html');
		await page.getByLabel('Chave administrativa').fill(admin);
		await page.getByRole('button', { name: 'Carregar contas para alteração' }).click();
		await page.getByLabel('Conta atual').selectOption('aurora');
		await page.getByLabel('Novo nickname').fill('Nova_Aurora');
		await page.getByRole('button', { name: 'Alterar nickname' }).click();
		await page.getByText('Novo: Nova_Aurora (novaaurora)', { exact: false }).waitFor();
		assert(JSON.parse(objects.get(registryKey)).accounts.aurora);
		await page.getByRole('button', { name: 'Confirmar alteração' }).click();
		await page.getByText('Nickname alterado para Nova_Aurora.', { exact: true }).waitFor();
		const backups = [...objects.keys()].filter(key => key.includes('/nickname-backups/'));
		assert.equal(backups.length, 1);
		assert.equal(JSON.parse(objects.get(backups[0])).account.name, 'Aurora');
		const updated = await load();
		assert.equal(updated.direct[0].players[0], 'novaaurora');
		assert.equal(updated.tieOrder[1], 'novaaurora');
		assert(updated.qualified.includes('novaaurora'));
		assert(updated.bracket[0].players.includes('novaaurora'));
		assert.equal((await (await post('campaign-history', { name: 'Nova_Aurora' })).json()).campaigns.length, 2);
		const movedPhoto = await get(`photos/novaaurora.jpg?v=${photoVersion}`);
		assert.equal(movedPhoto.status, 200);
		assert.deepEqual(Buffer.from(await movedPhoto.arrayBuffer()),
			objects.get(`/fixture/copa-tournaments/v1/photos/aurora/${photoVersion}.jpg`));
		assert.equal((await post('photo', { photo: null }, session)).status, 401);
		const temporary = await post('register', { name: 'Conta Duplicada QA', password: 'fixture only password' });
		assert.equal(temporary.status, 200);
		await page.getByRole('button', { name: 'Carregar contas para alteração' }).click();
		await page.getByLabel('Conta atual').selectOption('nereu');
		await page.getByRole('button', { name: 'Excluir conta', exact: true }).click();
		await page.getByText('A conta está vinculada a torneios ou ao histórico de batalhas.', { exact: true }).waitFor();
		assert.equal(await page.getByRole('button', { name: 'Confirmar exclusão' }).count(), 0);

		await page.getByLabel('Conta atual').selectOption('contaduplicadaqa');
		await page.getByRole('button', { name: 'Excluir conta', exact: true }).click();
		const typedName = page.getByLabel('Digite o nickname da conta para excluir');
		await typedName.fill('Conta Diferente');
		await page.getByRole('button', { name: 'Confirmar exclusão' }).click();
		await page.getByText('Digite o nickname exatamente como aparece na prévia.', { exact: true }).waitFor();
		assert(JSON.parse(objects.get(registryKey)).accounts.contaduplicadaqa);
		await typedName.fill('Conta Duplicada QA');
		await page.getByRole('button', { name: 'Confirmar exclusão' }).click();
		await page.getByText(/Conta Conta Duplicada QA excluída/).waitFor();
		const registryAfterDelete = JSON.parse(objects.get(registryKey));
		assert.equal(registryAfterDelete.accounts.contaduplicadaqa, undefined);
		assert(registryAfterDelete.accounts.nereu);
		assert.equal(registryAfterDelete.deletedNicknames.contaduplicadaqa.released, true);
		assert([...objects.keys()].some(key => key.includes('/private/deletion-backups/contaduplicadaqa/')));
		const oldPassword = 'first recovery fixture password';
		const newPassword = 'second recovery fixture password';
		const registered = await post('register', { name: 'Reset Seguro QA', password: oldPassword });
		assert.equal(registered.status, 200);
		const { token: oldToken } = await registered.json();
		const source = 'resetseguroqa';
		const accountBeforeReset = JSON.parse(objects.get(registryKey)).accounts[source];
		const pending = { action: 'preview-password-reset', source };
		assert.equal((await post('admin', pending, oldToken)).status, 403);
		assert.equal((await post('admin', { action: 'reset-password', source }, admin)).status, 400);
		await page.getByRole('button', { name: 'Carregar contas para alteração' }).click();
		await page.getByLabel('Conta atual').selectOption(source);
		await page.getByRole('button', { name: 'Redefinir senha', exact: true }).click();
		await page.getByText('Conta: Reset Seguro QA (resetseguroqa)', { exact: true }).waitFor();
		assert.deepEqual(JSON.parse(objects.get(registryKey)).accounts[source], accountBeforeReset);
		const codeField = page.getByLabel('Código de recuperação', { exact: true });
		assert.equal(await codeField.isVisible(), false);
		await page.getByRole('button', { name: 'Confirmar redefinição' }).click();
		await codeField.waitFor();
		const code = await codeField.inputValue();
		assert.match(code, /^[A-Za-z0-9_-]{43}$/);
		assert(!objects.get(registryKey).includes(code));
		assert.equal((await post('photo', { photo: null }, oldToken)).status, 401);
		assert.equal((await post('login', { name: source, password: oldPassword })).status, 401);
		await page.getByRole('button', { name: 'Ocultar código' }).click();
		assert.equal(await codeField.inputValue(), '');
		const recoveryPage = viewer.page;
		await recoveryPage.goto(origin + '/copa-conta.html');
		await recoveryPage.getByLabel('Código administrativo de uso único').fill(code);
		await recoveryPage.getByLabel('Nova senha Copa Rinha').fill(newPassword);
		await recoveryPage.getByRole('button', { name: 'Definir senha e entrar' }).click();
		await recoveryPage.waitForURL('**/copa-rinha.html');
		const resetRecord = JSON.parse(objects.get(registryKey)).accounts[source];
		assert.equal(resetRecord.registeredAt, accountBeforeReset.registeredAt);
		assert.notEqual(resetRecord.password, accountBeforeReset.password);
		assert(!objects.get(registryKey).includes(newPassword));
		assert.equal((await post('recover', { recovery: code, password: newPassword })).status, 401);
		assert.equal((await post('login', { name: source, password: newPassword })).status, 200);

		const avatars = page.getByRole('region', { name: 'Catálogo de avatares' });
		const avatarAdmin = value => post('admin', value, admin);
		assert.equal((await post('admin', { action: 'list-avatars' }, viewerSession)).status, 403);
		await avatars.getByRole('button', { name: 'Carregar catálogo' }).click();
		await avatars.getByText('Oguri Cap', { exact: true }).waitFor();
		const { PNG } = require(path.join(serverRoot, 'node_modules/pngjs'));
		const avatarFile = (color, left = 20) => {
			const png = new PNG({ width: 80, height: 80 });
			png.data.fill(0);
			for (let y = 12; y < 76; y++) {
				for (let x = left; x < 56; x++) png.data.set([...color, 255], (y * 80 + x) * 4);
			}
			return { name: 'avatar.png', mimeType: 'image/png', buffer: PNG.sync.write(png) };
		};
		const original = avatarFile([64, 180, 255]);
		const replacement = avatarFile([140, 240, 189], 30);
		const upload = avatars.getByLabel('Imagem PNG');
		const preview = avatars.getByAltText('Prévia do avatar');
		await upload.setInputFiles({ ...original, buffer: Buffer.from('PNG inválido') });
		await avatars.getByText('O arquivo deve ser um PNG válido.', { exact: true }).waitFor();
		assert(await avatars.getByRole('button', { name: 'Cadastrar avatar' }).isDisabled());
		await avatars.getByLabel('Identificador').fill('sprite-qa');
		await avatars.getByLabel('Nome do avatar').fill('Sprite QA');
		await upload.setInputFiles(original);
		await preview.waitFor();
		assert.match(await preview.getAttribute('src'), /^blob:/);
		assert.equal((await (await avatarAdmin({ action: 'list-avatars' })).json()).avatars.length, 0);
		page.once('dialog', dialog => dialog.accept());
		await avatars.getByRole('button', { name: 'Cadastrar avatar' }).click();
		await avatars.getByText('Avatar publicado.', { exact: true }).waitFor();
		const firstAvatar = (await (await avatarAdmin({ action: 'list-avatars' })).json()).avatars[0];
		assert.equal(firstAvatar.name, 'Sprite QA');
		assert.equal((await avatarAdmin({
			action: 'create-avatar', id: 'sprite-qa', name: 'Duplicado', image: original.buffer.toString('base64'),
		})).status, 409);
		await avatars.getByRole('button', { name: 'Editar Sprite QA' }).click();
		await avatars.getByLabel('Nome do avatar').fill('Sprite Copa QA');
		await upload.setInputFiles(replacement);
		await preview.evaluate(img => img.decode());
		page.once('dialog', dialog => dialog.accept());
		await avatars.getByRole('button', { name: 'Salvar avatar' }).click();
		await avatars.getByRole('button', { name: 'Editar Sprite Copa QA' }).waitFor();
		const edited = (await (await avatarAdmin({ action: 'list-avatars' })).json()).avatars[0];
		assert.notEqual(edited.revision, firstAvatar.revision);
		const asset = '/avatars/copa-avatar-sprite-qa.png';
		const cropResponse = await fetch(origin + asset + '?crop=1');
		assert.deepEqual((await cropResponse.json()).slice(0, 6), [80, 80, 30, 56, 12, 76]);
		const spriteResponse = await fetch(origin + asset);
		assert.equal(spriteResponse.headers.get('content-type'), 'image/png');
		assert.equal((await fetch(origin + asset, { headers: { 'If-None-Match': spriteResponse.headers.get('etag') } })).status, 304);
		assert((await spriteResponse.arrayBuffer()).byteLength > 0);

		const member = await pageAt(390, 'Nereu', viewerSession);
		await member.page.evaluate(() => PS.join('copatrainer-nereu'));
		await member.page.getByRole('button', { name: 'Editar perfil' }).click();
		await member.page.getByRole('button', { name: 'Escolher avatar' }).click();
		await member.page.getByLabel('Pesquisar avatar').fill('sprite-qa');
		await member.page.getByRole('button', { name: 'sprite-qa', exact: true }).click();
		await member.page.getByLabel('Espécie ou forma').fill('Sylveon');
		const duo = member.page.locator('.copa-editor-duo');
		await duo.locator('.copa-online-avatar[data-profile-tight] img').evaluate(img => img.decode());
		await duo.locator('.copa-partner-sprite[data-profile-tight]').waitFor();
		assert(await duo.evaluate(pair => {
			const [trainer, partner] = [...pair.children].map(element => element.getBoundingClientRect());
			return Math.abs(trainer.bottom - partner.bottom) < 1;
		}));
		const touchSprite = duo.locator('.copa-partner-sprite');
		await touchSprite.scrollIntoViewIfNeeded();
		const touchBox = await touchSprite.boundingBox();
		const partnerTouch = await member.page.context().newCDPSession(member.page);
		const touchX = touchBox.x + touchBox.width / 2, touchY = touchBox.y + touchBox.height / 2;
		await partnerTouch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: touchX, y: touchY }] });
		await partnerTouch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: touchX + 10, y: touchY - 12 }] });
		await partnerTouch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
		assert.equal(await touchSprite.evaluate(el => getComputedStyle(el).translate), '10px -12px');

		await member.page.getByRole('button', { name: 'Salvar perfil' }).click();
		await member.page.locator('#room-copatrainer-nereu .copa-trainer-duo img[src*="copa-avatar-sprite-qa"]').waitFor();
		const deletion = { action: 'delete-avatar', id: edited.id, revision: edited.revision, currentName: edited.name };
		assert.equal((await avatarAdmin(deletion)).status, 409);
		await avatars.getByRole('button', { name: 'Carregar catálogo' }).click();
		await avatars.getByText('sprite-qa · Em uso por 1').waitFor();
		assert(await avatars.getByRole('button', { name: 'Excluir Sprite Copa QA' }).isDisabled());
		await member.page.getByRole('button', { name: 'Editar perfil' }).click();
		await member.page.getByRole('button', { name: 'Escolher avatar' }).click();
		await member.page.getByLabel('Pesquisar avatar').fill('oguri');
		await member.page.getByRole('button', { name: 'oguri-cap', exact: true }).click();
		await member.page.getByRole('button', { name: 'Salvar perfil' }).click();
		await member.page.locator('#room-copatrainer-nereu .copa-trainer-duo img[src*="oguri-cap"]').waitFor();
		await avatars.getByRole('button', { name: 'Carregar catálogo' }).click();
		await avatars.getByText('sprite-qa · Disponível').waitFor();
		page.once('dialog', dialog => dialog.dismiss());
		await avatars.getByRole('button', { name: 'Excluir Sprite Copa QA' }).click();
		assert.equal((await (await avatarAdmin({ action: 'list-avatars' })).json()).avatars.length, 1);
		page.once('dialog', dialog => dialog.accept());
		await avatars.getByRole('button', { name: 'Excluir Sprite Copa QA' }).click();
		await avatars.getByText('Avatar removido do catálogo.', { exact: true }).waitFor();
		delete require.cache[require.resolve(accountModule)];
		assert.deepEqual((await (await avatarAdmin({ action: 'list-avatars' })).json()).avatars, []);
		assert.equal((await fetch(origin + asset)).status, 200);
		assert.deepEqual(member.errors, []);

		assert.deepEqual([...errors, ...viewer.errors], []);
		console.log('Copa tournaments and campaign history passed, including owner writes, mouse/pinch crop, mobile reading, R2 reload, one-time password recovery, and avatar catalog publication and protection.');
	} finally {
		await browser?.close();
		web?.close();
		s3.close();
	}
}

main().catch(error => { console.error(error); process.exitCode = 1; });
