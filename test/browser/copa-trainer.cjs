// Trainer Card browser coverage with isolated account, presence and replay services.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const http = require('node:http');
const {chromium} = require('playwright');
const {serveNativeSprite, assertSpriteElementsLoaded, loadSprite, manifest} = require('./copa-sprite-assets.cjs');

const root = path.resolve(__dirname, '../../play.pokemonshowdown.com');
const endpoint = 'https://copa-rinha-showdown.onrender.com';
const screenshots = process.env.COPA_TRAINER_SCREENSHOTS;
const member = {name:'Alice', avatar:'oguri-cap', partner:{species:'sylveon', shiny:false}, online:true, rooms:['Lobby']};
const pokemon = (species, shiny = false) => ({species, shiny});
const team = [pokemon('sylveon'), pokemon('greninjamega'), pokemon('charizardmegax'), pokemon('rotomwash', true),
	pokemon('kingambit'), pokemon('landorustherian')];

const spriteGateway = process.env.COPA_LEGACY_SPRITE_GATEWAY;
const handleSprite = spriteGateway && require(spriteGateway).handleCopaLegacySprite;
if (handleSprite) global.Config = { copaRinhaSingleFormat:true };
async function upstreamSprite(url) {
	const sprite = new URL(url).pathname.slice('/sprites/'.length);
	return manifest.assets[sprite] ? new Response(await loadSprite(sprite)) : new Response(null, {status:404});
}

(async () => {
	const server = http.createServer(async (req, res) => {
		if (handleSprite && handleSprite(req, res, upstreamSprite)) return;
		const pathname = new URL(req.url, 'http://localhost').pathname;
		const file = path.resolve(root, pathname === '/' ? 'index.html' : '.' + pathname);
		if (!file.startsWith(root + path.sep)) return res.writeHead(403).end();
		try {
			const body = await fs.readFile(file);
			const type = {'.js':'text/javascript','.html':'text/html','.css':'text/css','.png':'image/png',
				'.jpg':'image/jpeg','.json':'application/json','.woff2':'font/woff2'}[path.extname(file)];
			res.writeHead(200, {'Content-Type':type || 'application/octet-stream'}).end(body);
		} catch { res.writeHead(404).end(); }
	});
	await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
	const origin = `http://127.0.0.1:${server.address().port}`;
	const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH || '/usr/bin/chromium', args:['--no-sandbox']});
	try {
		for (const width of [1440,390]) {
			const context = await browser.newContext({viewport:{width,height:width < 500 ? 640 : 900}, hasTouch:width < 500});
			const page = await context.newPage();
			const errors = [];
			const messages = [];
			page.on('pageerror', error => errors.push(error.message));
			const initial = {region:'Unova', dreamTeam:team, banner:'', bio:'Treinadora de Unova. Minha dupla é Oguri Cap e Sylveon.'};
			let card = structuredClone(initial), socket, nicknameColor;
			const exportRequests = new Set();
			const exportTeam = team.map((pokemon, index) => ({
				...pokemon, species: index === 0 ? 'charizard' : pokemon.species, shiny: index === 2 || pokemon.shiny, nickname: ['Aurora do Vento', '', 'Chama Incandescente', 'Faísca do Horizonte', '', 'Guardião das Nuvens'][index],
				crop: index === 3 ? {x:0.10,y:-0.14,zoom:1.55} : {x:0,y:0,zoom:1},
			}));
			const campaign = (game, number) => ({id:game+number, game, number, team:exportTeam});
			let campaigns = [campaign('blue',2), campaign('red',1), campaign('blue',1)];

			const initialBadges = ['Johto','Unova','Galar'];
			let badgesForAlice = initialBadges;
			const completeBadges = ['Kanto','Johto','Hoenn','Sinnoh','Unova','Kalos','Alola','Galar','Hisui','Paldea'];
			await page.addInitScript(() => {
				window.Worker = undefined;
				Object.defineProperty(navigator, 'clipboard', {value:{writeText: async text => { window.copiedDiscord = text; }}});
				localStorage.setItem('copa-rinha:account-session:v1', JSON.stringify({
					name:'Alice', token:'a'.repeat(43), expires:Date.now()+86400000,
				}));
			});
			await page.routeWebSocket(/^wss:\/\/copa-rinha-showdown\.onrender\.com(?::443)?\/showdown\/websocket$/, ws => {
				socket = ws;
				ws.send('|formats|,1|Copa Rinha|[Gen 9] Copa Rinha II,e\n|updateuser| Guest 1|0|167\n|challstr|4|fixture');
				ws.onMessage(raw => {
					const msg = String(raw);
					messages.push(msg);
					if (msg.trim() === '|/cmd copaavatars') ws.send('|queryresponse|copaavatars|["marnie","oguri-cap"]');
					if (msg.endsWith('/cmd userdetails bob')) ws.send('|queryresponse|userdetails|' +
						JSON.stringify({userid:'bob', name:'Bob', avatar:'ethan', rooms:{lobby:{}}}));
					if (msg.includes('/trn Alice')) ws.send('|updateuser| Alice|1|oguri-cap');
					if (msg.includes('/join lobby')) ws.send('>lobby\n|init|chat\n|title|Lobby');
					if (msg.includes('/cmd copapresence')) ws.send('|queryresponse|copapresence|' +
						JSON.stringify({members:[member], users:[{...member,status:"",statusType:"online"}], guests:0,total:1,
							nicknames:[{id:'alice',color:nicknameColor,gold:badgesForAlice.length===10,badges:badgesForAlice}]}));
				});
			});
			await page.route('**/*', async route => {
				const url = new URL(route.request().url());
				if (url.href.startsWith(endpoint + '/copa-rinha/accounts/')) {
					const action = url.pathname.split('/').pop();
					if (action === 'campaign-history') return route.fulfill({json:{campaigns}});
					if (action === 'save-profile') {
						assert.equal(route.request().headers().authorization, 'Bearer ' + 'a'.repeat(43));
						const { card: changes, nicknameColor: color } = route.request().postDataJSON();
						assert.deepEqual(Object.keys(changes).sort(), ['banner','bio','discord','twitter']);
						card = {...card, ...changes};
						if (color !== undefined) nicknameColor = color;
						return route.fulfill({json:{card}});
					}
					if (action === 'trainer' && route.request().postDataJSON().name !== 'alice') {
						return route.fulfill({json:{trainer:null}});
					}
					if (action === 'trainer') return route.fulfill({json:{trainer:{
						...member, registeredAt:'2026-11-19T20:00:00Z', badges:badgesForAlice, card, nicknameColor,
						stats:{total:12,wins:8,losses:3},
					}}});
					if (action === 'profile') return route.fulfill({json:{member:{...member,nicknameColor}}});
					return route.fulfill({json:{name:'Alice',token:'a'.repeat(43),expires:Date.now()+86400000}});
				}
				if (url.href.startsWith(endpoint + '/copa-rinha/replays/')) {
					assert.equal(url.searchParams.get('player'), 'alice');
					const next = !!url.searchParams.get('cursor');
					return route.fulfill({json:{cursor:next ? null : 'next', replays:[{
						id:(next ? 'b' : 'a').repeat(32), createdAt:'2026-11-23T20:00:00Z',
						players:[{name:'Alice',userid:'alice'},{name:next ? 'Davi' : 'Bob',userid:next ? 'davi' : 'bob'}],
						winner:next ? 'Davi' : 'Alice',
					}]}});
				}
				if (url.pathname.endsWith('/config/config.js')) return route.fulfill({contentType:'text/javascript',body:
					"var Config={customcolors:{},whitelist:[],routes:{client:'play.pokemonshowdown.com'},defaultserver:{id:'showdown',host:'sim3.psim.us',port:443}};"});
				if (url.origin === endpoint && url.pathname.startsWith('/copa-rinha/legacy-sprites/')) {
					exportRequests.add(url.pathname.split('/legacy-sprites/')[1]);
					if (handleSprite) return route.fulfill({response:await route.fetch({url:origin + url.pathname})});
					const sprite = url.pathname.slice('/copa-rinha/legacy-sprites/'.length);
					if (!manifest.assets[sprite]) return route.fulfill({status:404});
					return route.fulfill({body:await loadSprite(sprite), contentType:'image/png',
						headers:{'access-control-allow-origin':'*'}});
				}
				if (await serveNativeSprite(route, false)) return;
				return url.origin === origin ? route.continue() : route.abort();
			});
			await page.goto(origin);
			await page.waitForFunction(() => window.PS?.user?.named);
			const home = page.locator('#room-');
			const trainer = page.locator('#room-copatrainer-alice .copa-trainer');
			const popup = page.locator('#room-copatrainer-alice.ps-popup');
			const editor = page.locator('#room-copatraineredit-alice.ps-room .copa-trainer');
			const heading = trainer.getByRole('heading', {name:'Alice',exact:true});
			const capture = async (name, area = trainer) => {
				if (!screenshots) return;
				await fs.mkdir(screenshots,{recursive:true});
				await area.screenshot({path:path.join(screenshots,`${name}-${width}.png`)});
			};
			for (const shortcut of ['button','link']) {
				await page.locator('button[data-href="options"]:visible').last().click();
				const settings = page.locator('#room-options');
				await settings.getByRole(shortcut,{name:shortcut === 'button' ? 'Meu perfil' : 'Alice',exact:true}).click();
				await settings.waitFor({state:'hidden'});
				await popup.waitFor();
				await trainer.getByRole('button',{name:'Editar perfil'}).waitFor();
				await popup.getByRole('button',{name:'Fechar perfil'}).click();
				await popup.waitFor({state:'hidden'});
			}
			await page.locator('button[data-href="options"]:visible').last().click();
			const settings = page.locator('#room-options');
			for (const name of ['Avatar...', 'Pokémon parceiro', 'Cor do nickname']) {
				assert.equal(await settings.getByRole('button', { name, exact:true }).count(), 0);
			}
			await settings.getByRole('button', { name:'Meu perfil' }).click();
			await trainer.getByRole('button', { name:'Editar perfil' }).click();
			const colors = editor.getByRole('region', { name:'Cor do nickname' });
			const hex = colors.getByLabel('HEX');
			await hex.fill('#101d30');
			assert(await editor.getByRole('button',{name:'Salvar perfil',exact:true}).isDisabled());
			await colors.getByRole('button',{name:'Restaurar padrão do Showdown'}).click();
			assert.equal(await hex.inputValue(),'');
			const wheel = colors.locator('.copa-color-wheel');
			if (width < 500) await wheel.tap({position:{x:80,y:40}});
			else await wheel.click({position:{x:80,y:40}});
			assert.match(await hex.inputValue(),/^#[0-9a-f]{6}$/);
			await colors.getByLabel('Luminosidade').press('ArrowRight');
			await hex.fill('#8CF0BD');
			await capture('seletor-cores', colors);
			assert.equal(await colors.locator('.copa-color-preview').evaluate(el=>getComputedStyle(el).color),'rgb(140, 240, 189)');
			await editor.getByRole('button',{name:'Salvar perfil',exact:true}).click();
			await editor.waitFor({state:'hidden'});
			await popup.waitFor();
			assert.equal(nicknameColor,'#8cf0bd');
			await page.evaluate(() => PS.closeAllPopups());
			await home.locator('a[href="copamembers"]').click();
			await page.locator('#room-copamembers img[src$="/oguri-cap.png"]').waitFor();
			await assertSpriteElementsLoaded(page, '#room-copamembers img[src$="/oguri-cap.png"]');
			await page.locator('#room-copamembers').getByRole('link',{name:'Alice',exact:true}).click();
			await heading.waitFor();
			await page.waitForFunction(() => getComputedStyle(document.querySelector('#room-copatrainer-alice h1')).color === 'rgb(140, 240, 189)');
			assert.equal(await page.locator('#room-copamembers [data-copa-name=alice]').evaluate(el=>getComputedStyle(el).color),'rgb(140, 240, 189)');
			assert.deepEqual(await trainer.locator('nav button').allTextContents(), ['Insígnias','Legado','Visão geral']);
			await assertSpriteElementsLoaded(page, '#room-copatrainer-alice img[src$="/oguri-cap.png"]');
			await trainer.locator('.copa-trainer-duo [data-profile-tight]').nth(1).waitFor();
			const dream = trainer.getByRole('region',{name:'Hall da Fama de Unova'});
			const grid = dream.locator('.copa-trainer-team');
			const tabs = trainer.getByRole('navigation',{name:'Seções do perfil'});
			const badgesTab = tabs.getByRole('button',{name:'Insígnias'});
			assert.equal(await badgesTab.getAttribute('aria-pressed'), 'true');
			assert((await dream.boundingBox()).y < (await tabs.boundingBox()).y);
			assert.equal(await grid.locator('li').count(),6);
			assert.equal(await grid.evaluate(el => getComputedStyle(el).gridTemplateColumns.split(' ').length), width > 700 ? 6 : 3);
			await assertSpriteElementsLoaded(page, '#room-copatrainer-alice img');
			await trainer.locator('[data-profile-tight]').nth(1).waitFor();
			await popup.waitFor();
			assert.equal(await editor.count(),0);
			if (width < 500) {
				const scrolling = await popup.evaluate(el => {
					const overflows = el.scrollHeight > el.clientHeight;
					el.scrollTop = el.scrollHeight;
					const scrolled = el.scrollTop > 0;
					el.scrollTop = 0;
					return overflows && scrolled;
				});
				assert(scrolling, 'mobile profile scrolls inside the popup');
			}
			await capture('popup', page.locator('body'));
			const badges = trainer.getByRole('region',{name:'Insígnias regionais'});
			assert.equal(await badges.getByRole('button').count(), 10);
			assert.equal(await badges.locator('.earned').count(), 3);
			assert.equal(await badges.locator('.locked').count(), 7);
			assert.deepEqual(await badges.locator('img').evaluateAll(images => images.map(image => {
				const region = image.parentElement.querySelector('span').textContent.toLowerCase();
				const style = getComputedStyle(image);
				return [image.src.endsWith(`/${region}.png`), style.imageRendering, style.filter];
			})), ['locked','earned','locked','locked','earned','locked','locked','earned','locked','locked']
				.map(state => [true, 'pixelated', state === 'earned' ? 'none' : 'grayscale(1) brightness(0.5)']));
			await badges.getByRole('button',{name:'Johto · Conquistada'}).click();
			await badges.getByRole('status').getByText('Johto · Conquistada').waitFor();
			await capture('insignias', badges);
			const lockedBadge = badges.getByRole('button',{name:'Kanto · Bloqueada'});
			if (width < 500) await lockedBadge.tap();
			else {
				await lockedBadge.hover();
				assert.equal(await lockedBadge.getAttribute('title'), 'Kanto');
				await lockedBadge.click();
			}
			await badges.getByRole('status').getByText('Kanto · Bloqueada').waitFor();
			await trainer.getByRole('button',{name:'Legado',exact:true}).click();
			const legacy = trainer.locator('.copa-campaign-history');
			const legacyHeading = legacy.locator('.copa-history-heading');
			await legacyHeading.getByRole('heading',{name:'Legado',exact:true}).waitFor();
			await legacyHeading.getByRole('button',{name:'Editar campanhas'}).waitFor();
			assert.deepEqual(await legacy.locator('.copa-history-game').allTextContents(),
				['Pokémon Red','Pokémon Blue #1','Pokémon Blue #2']);
			const downloadLegacy = legacy.getByRole('button', {name:'Baixar imagem do legado'});
			const exportPng = async height => {
				const [download] = await Promise.all([page.waitForEvent('download'), downloadLegacy.click()]);
				assert.equal(download.suggestedFilename(), 'legado-Alice.png');
				const png = await fs.readFile(await download.path());
				assert.equal(png.toString('ascii', 12, 16), 'IHDR');
				assert.equal(png.readUInt32BE(16), 1600);
				assert.equal(png.readUInt32BE(20), height);
				const compressed = png.subarray(41, 41 + png.readUInt32BE(33));
				assert.equal(require("node:zlib").inflateSync(compressed).length, (1600 * 4 + 1) * height);
				return png;
			};
			const demo = await exportPng(792);
			await legacy.getByRole('img', {name:'Charizard', exact:true}).first().evaluate(image => image.decode());
			for (const sprite of ['gen5/charizard.png','gen5-shiny/charizard-megax.png','gen5-shiny/rotom-wash.png']) {
				assert(exportRequests.has(sprite), sprite);
			}
			if (process.env.COPA_LEGACY_EXPORT_DEMO && width === 1440) {
				await fs.writeFile(process.env.COPA_LEGACY_EXPORT_DEMO, demo);
			}
			if (process.env.COPA_LEGACY_EXPORT_DEMO && width === 390) {
				assert.deepEqual(demo, await fs.readFile(process.env.COPA_LEGACY_EXPORT_DEMO));
			}
			const savedTeam = campaigns[0].team;
			campaigns[0].team = [{...savedTeam[0], species:'bulbasaur'}, ...savedTeam.slice(1)];
			await trainer.getByRole('button',{name:'Insígnias',exact:true}).click();
			await trainer.getByRole('button',{name:'Legado',exact:true}).click();
			await downloadLegacy.click();
			await legacy.getByRole('alert').getByText('Não foi possível carregar o sprite de Bulbasaur.', {exact:false}).waitFor();
			campaigns[0].team = savedTeam;
			if (width === 390) {
				campaigns = Array.from({length:100}, (_, index) => campaign('red', index + 1));
				await trainer.getByRole('button',{name:'Insígnias',exact:true}).click();
				await trainer.getByRole('button',{name:'Legado',exact:true}).click();
				await legacy.getByText('#100', {exact:true}).waitFor();
				await exportPng(19222);
			}
			await capture('legado');
			await trainer.getByRole('button',{name:'Visão geral'}).click();
			await trainer.getByText('67%',{exact:true}).waitFor();
			await dream.waitFor({state:'visible'});
			await badges.waitFor({state:'hidden'});
			await capture('visao-geral');
			assert.deepEqual(await trainer.locator('.copa-trainer-body h2').allTextContents().then(headings => headings.slice(-2)),
				['Batalhas contra jogadores','Replays']);
			await trainer.getByText('Bob',{exact:true}).waitFor();
			await dream.waitFor({state:'visible'});
			await badges.waitFor({state:'hidden'});
			await trainer.getByRole('button',{name:'Carregar mais'}).click();
			await trainer.getByText('Davi',{exact:true}).waitFor();
			assert.deepEqual(await trainer.getByRole('link',{name:'Assistir'}).evaluateAll(links => links.map(link => link.search)),
				[`?id=${'a'.repeat(32)}`,`?id=${'b'.repeat(32)}`]);
			await capture('replays');
			await badgesTab.click();
			await badges.waitFor({state:'visible'});
			await dream.waitFor({state:'visible'});
			await trainer.getByRole('button',{name:'Editar perfil'}).click();
			assert.equal(await trainer.locator('.copa-trainer-socials').count(), 0);
			await editor.getByLabel('Biografia').fill('Biografia atualizada.');
			await editor.getByLabel('Twitter/X').fill('copa_teste');
			await editor.getByLabel('Discord', {exact:true}).fill('copa.teste');
			assert.equal(await editor.getByLabel('Pokémon 1').count(),0);
			assert.equal(await editor.getByLabel('Região de origem').count(),0);
			await editor.getByLabel('Escolher fundo').setInputFiles(path.join(root,'assets/copa-rinha/poliwhirl-wallpaper.jpg'));
			await editor.getByRole('button',{name:'Confirmar recorte'}).click();
			await page.waitForFunction(() => document.querySelector('.copa-trainer-header').style.backgroundImage.includes('data:image/jpeg'));
			await popup.waitFor({state:'hidden'});
			await capture('editar', editor);
			await editor.getByRole('button',{name:'Salvar perfil'}).click();
			await editor.getByRole('heading',{name:'Editar perfil'}).waitFor({state:'hidden'});
			assert.equal(card.bio,'Biografia atualizada.');
			assert.equal(card.dreamTeam[0].species,team[0].species);
			assert.match(card.banner,/^data:image\/jpeg;base64,/);
			await popup.waitFor();
			await capture('fundo-personalizado');
			const xLink = trainer.getByRole('link',{name:'Twitter/X @copa_teste'});
			assert.equal(await xLink.getAttribute('href'), 'https://x.com/copa_teste');
			await trainer.getByRole('button',{name:'Copiar Discord @copa.teste'}).click();
			await trainer.getByText('Discord copiado.').waitFor();
			assert.equal(await page.evaluate(() => window.copiedDiscord), 'copa.teste');
			await trainer.getByRole('button',{name:'Editar perfil'}).click();
			await editor.getByLabel('Twitter/X').fill('');
			await editor.getByLabel('Discord', {exact:true}).fill('');
			await editor.getByRole('button',{name:'Salvar perfil'}).click();
			await popup.waitFor();
			assert.equal(await trainer.locator('.copa-trainer-socials').count(), 0);
			await popup.getByRole('button',{name:'Fechar perfil'}).click();
			await popup.waitFor({state:'hidden'});
			await page.evaluate(() => PS.join(''));
			await home.locator('a[href="users"]').click();
			const lookup = page.locator('#room-users input[name=username]');
			await lookup.fill('Alice'); await lookup.press('Enter');
			await page.locator('#room-users').getByRole('link',{name:'Alice',exact:true}).click();
			await heading.waitFor();
			await page.keyboard.press('Escape');
			await popup.waitFor({state:'hidden'});
			await page.evaluate(() => PS.join(''));
			await home.locator('a[href="lobby"]').click();
			await page.locator('#room-lobby .chat-log').waitFor();
			await page.evaluate(() => {
				window.copaPopupTest = {lobby:PS.rooms.lobby, connection:PS.connection};
			});
			socket.send('>lobby\n|c| Alice|Olá\n|c| Bob|Olá também');
			const lobby = page.locator('#room-lobby');
			const chatName = lobby.locator('.chat-log [data-copa-name=alice]').first();
			await chatName.waitFor();
			const publishBadges = async () => {
				await page.waitForFunction(() => !window.CopaRinhaPresence.pending);
				await page.evaluate(() => window.CopaRinhaPresence.refresh());
			};
			badgesForAlice = completeBadges;
			await publishBadges();
			await page.waitForFunction(() => getComputedStyle(
				document.querySelector('#room-lobby .chat-log [data-copa-name=alice]')).color === 'rgb(243, 206, 119)');
			assert.equal(await chatName.evaluate(el=>getComputedStyle(el).backgroundImage),'none');
			await chatName.click();
			await trainer.getByText('10/10').waitFor();
			assert.match(await heading.evaluate(el=>getComputedStyle(el).backgroundImage), /linear-gradient/);
			await capture('ouro');
			badgesForAlice = initialBadges;
			await publishBadges();
			await trainer.getByText('3/10').waitFor();
			assert.equal(await heading.evaluate(el=>getComputedStyle(el).backgroundImage),'none');
			assert.equal(await chatName.evaluate(el=>getComputedStyle(el).color),'rgb(140, 240, 189)');
			await popup.getByRole('button',{name:'Fechar perfil'}).click();

			await lobby.locator('.chat-log .username').filter({hasText:'Alice'}).click();
			await heading.waitFor();
			assert.equal(await page.locator('#room-user-alice').count(),0);
			await capture('popup-no-lobby', page.locator('body'));
			await page.mouse.click(3,3);
			await popup.waitFor({state:'hidden'});
			assert(await page.evaluate(() => PS.room === window.copaPopupTest.lobby && PS.connection === window.copaPopupTest.connection));
			assert(!messages.includes('|/leave lobby'));
			await lobby.locator('.chat-log .username').filter({hasText:'Bob'}).click();
			const other = page.locator('#room-copatrainer-bob.ps-popup');
			await other.getByRole('heading',{name:'Bob',exact:true}).waitFor();
			assert.equal(await other.getByRole('button',{name:'Editar perfil'}).count(),0);
			await other.getByRole('button',{name:'Desafiar'}).click();
			await page.waitForFunction(() => PS.rooms['dm-bob']?.challengeMenuOpen);
			await page.evaluate(() => PS.join('lobby'));
			await lobby.locator('.chat-log .username').filter({hasText:'Bob'}).click();
			await other.getByRole('button',{name:'Mensagem'}).click();
			await other.waitFor({state:'hidden'});
			await page.waitForFunction(() => !!PS.rooms['dm-bob']);
			assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),true);
			assert.deepEqual(errors,[]);
			console.log(`Trainer card, members/search/Lobby, static sprites, badges, replays and editing passed at ${width}px`);
			await context.close();
		}
	} finally {
		await browser.close();
		await new Promise(resolve => server.close(resolve));
	}
})().catch(error => { console.error(error); process.exitCode = 1; });
