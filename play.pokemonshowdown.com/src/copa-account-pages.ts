/* eslint-disable no-restricted-globals */
/* eslint-disable no-restricted-syntax */
/** Standalone account pages intentionally do not load the battle/chat client. */
const copaAccountEndpoint = 'https://copa-rinha-showdown.onrender.com/copa-rinha/accounts/';
const copaRecoverForm = document.getElementById('recover-form') as HTMLFormElement | null;
const copaInput = (id: string) => document.getElementById(id) as HTMLInputElement;
async function copaAccountRequest(action: string, body: object, adminKey?: string) {
	const response = await fetch(copaAccountEndpoint + action, { method: 'POST', credentials: 'omit', cache: 'no-store',
		headers: { 'Content-Type': 'application/json', ...(adminKey ? { Authorization: `Bearer ${adminKey}` } : {}) },
		body: JSON.stringify(body), signal: AbortSignal.timeout(15000) });
	const value = await response.json();
	if (!response.ok)
		throw new Error(value.error || 'Não foi possível concluir a solicitação.');
	return value;
}
async function copaAdminRequest(body: object) {
	const key = copaInput('admin-key').value;
	if (!key) throw new Error('Informe a chave administrativa.');
	return copaAccountRequest('admin', body, key);
}
function setupNicknameEditor(form: HTMLFormElement) {
	const source = form.elements.namedItem('source') as HTMLSelectElement;
	const nickname = form.elements.namedItem('nickname') as HTMLInputElement;
	const load = form.querySelector<HTMLButtonElement>('#nickname-accounts')!;
	const submit = form.querySelector<HTMLButtonElement>('button[type=submit]')!;
	const confirm = form.querySelector<HTMLButtonElement>('#nickname-confirm')!;
	const deletePreview = form.querySelector<HTMLButtonElement>('#account-delete-preview')!;
	const deleteReview = form.querySelector<HTMLElement>('#account-delete-review')!;
	const deleteName = form.querySelector<HTMLInputElement>('#account-delete-name')!;
	const deleteConfirm = form.querySelector<HTMLButtonElement>('#account-delete-confirm')!;
	const resetPreview = form.querySelector<HTMLButtonElement>('#password-reset-preview')!;
	const resetConfirm = form.querySelector<HTMLButtonElement>('#password-reset-confirm')!;
	const resetResult = document.querySelector<HTMLElement>('#password-reset-result')!;
	const resetCode = copaInput('password-reset-code');
	const resetExpiry = document.querySelector<HTMLElement>('#password-reset-expiry')!;
	const hideCode = () => {
		resetCode.value = '';
		resetExpiry.textContent = '';
		resetResult.hidden = true;
	};
	document.querySelector<HTMLButtonElement>('#password-reset-hide')!.onclick = hideCode;
	window.addEventListener('pagehide', hideCode);
	const status = document.querySelector<HTMLElement>('#nickname-status')!;
	const preview = document.querySelector<HTMLElement>('#nickname-preview')!;
	let pending: { source: string, nickname: string, confirmation: string } | null = null;
	let pendingDeletion: { source: string, current: string, confirmation: string } | null = null;
	let pendingReset: { source: string, confirmation: string } | null = null;
	const clear = () => {
		pendingReset = null;
		resetConfirm.hidden = true;
		hideCode();
		pending = null;
		confirm.hidden = true;
		pendingDeletion = null;
		deleteName.value = '';
		deleteReview.hidden = true;
		preview.textContent = '';
	};
	const run = async (work: () => Promise<void>) => {
		const fields = [
			load, submit, confirm, source, nickname, deletePreview, deleteName, deleteConfirm, resetPreview, resetConfirm,
		];
		for (const field of fields) field.disabled = true;
		status.textContent = 'Processando…';
		try {
			await work();
		} catch (error) {
			clear();
			status.textContent = (error as Error).message;
		} finally {
			for (const field of fields) field.disabled = false;
		}
	};
	source.onchange = clear;
	nickname.oninput = clear;
	load.onclick = () => {
		clear();
		void run(async () => {
			const { accounts } = await copaAdminRequest({ action: 'list' });
			source.replaceChildren(new Option('Selecione uma conta', ''));
			for (const account of accounts) {
				if (account.registered) source.add(new Option(account.name, account.id));
			}
			status.textContent = 'Selecione a conta para conferir a alteração.';
		});
	};
	form.onsubmit = event => {
		event.preventDefault();
		clear();
		void run(async () => {
			const values = { source: source.value, nickname: nickname.value };
			const result = await copaAdminRequest({ action: 'preview-nickname', ...values });
			pending = { ...values, confirmation: result.confirmation };
			const history = (result.history as { at: string, from: string, to: string }[]).map(
				entry => `${entry.at} · ${entry.from} → ${entry.to}`
			);
			preview.textContent = [
				`Atual: ${result.current} (${result.currentId})`,
				`Novo: ${result.nickname} (${result.newId})`,
				...history,
			].join('\n');
			status.textContent = 'Confira os dados. Ao confirmar, o servidor fará backup e encerrará as sessões da conta.';
			confirm.hidden = false;
		});
	};
	confirm.onclick = () => {
		if (!pending) return;
		const values = pending;
		void run(async () => {
			const result = await copaAdminRequest({ action: 'change-nickname', ...values });
			clear();
			const selected = source.selectedOptions[0];
			selected.text = result.nickname;
			selected.value = result.id;
			nickname.value = '';
			status.textContent = `Nickname alterado para ${result.nickname}.`;
		});
	};
	resetPreview.onclick = () => {
		clear();
		if (!source.value) {
			status.textContent = 'Selecione a conta cuja senha deseja redefinir.';
			return;
		}
		void run(async () => {
			const result = await copaAdminRequest({ action: 'preview-password-reset', source: source.value });
			pendingReset = { source: result.id, confirmation: result.confirmation };
			preview.textContent = `Conta: ${result.name} (${result.id})`;
			status.textContent = 'A confirmação encerrará todas as sessões e exigirá que o jogador defina uma nova senha.';
			resetConfirm.hidden = false;
		});
	};
	resetConfirm.onclick = () => {
		if (!pendingReset) return;
		const values = pendingReset;
		void run(async () => {
			const result = await copaAdminRequest({ action: 'reset-password', ...values });
			clear();
			resetCode.value = result.recovery;
			resetExpiry.textContent = `Válido para um único uso até ${new Date(result.expires).toLocaleString('pt-BR')}.`;
			resetResult.hidden = false;
			status.textContent = `Código gerado para ${result.name}. As sessões anteriores foram encerradas.`;
			resetCode.select();
		});
	};
	deletePreview.onclick = () => {
		clear();
		if (!source.value) {
			status.textContent = 'Selecione a conta que deseja excluir.';
			return;
		}
		void run(async () => {
			const result = await copaAdminRequest({ action: 'preview-delete-account', source: source.value });
			preview.textContent = [
				`Conta: ${result.current} (${result.id})`,
				`Cadastro: ${result.registeredAt || 'indisponível'}`,
				`Estado: ${result.disabled ? 'desativada' : 'ativa'} · Sessões válidas: ${result.sessions}`,
				`Avatar: ${result.avatar || 'padrão'} · Parceiro: ${result.partner?.species || 'nenhum'}`,
				`Insígnias: ${result.badges.join(', ') || 'nenhuma'} · Foto: ${result.hasPhoto ? 'sim' : 'não'}`,
			].join('\n');
			if (result.reason) {
				status.textContent = result.reason;
				return;
			}
			pendingDeletion = { source: result.id, current: result.current, confirmation: result.confirmation };
			status.textContent = 'A confirmação fará backup, excluirá a conta e encerrará todas as sessões dela.';
			deleteReview.hidden = false;
		});
	};
	deleteName.onkeydown = event => {
		if (event.key === 'Enter') event.preventDefault();
	};
	deleteConfirm.onclick = () => {
		if (!pendingDeletion) return;
		const { source: id, current, confirmation } = pendingDeletion;
		const typed = deleteName.value;
		if (typed !== current) {
			status.textContent = 'Digite o nickname exatamente como aparece na prévia.';
			return;
		}
		void run(async () => {
			await copaAdminRequest({ action: 'delete-account', source: id, nickname: typed, confirmation });
			clear();
			source.selectedOptions[0]?.remove();
			source.value = '';
			status.textContent = `Conta ${current} excluída. O identificador está disponível para alteração de nickname.`;
		});
	};
}

const nicknameEditor = document.querySelector<HTMLFormElement>('#nickname-editor');
if (nicknameEditor) setupNicknameEditor(nicknameEditor);

interface CopaAdminTrainerProfile {
	name: string;
	region: string;
	dreamTeam: ({ species: string, shiny: boolean } | null)[];
	badges: string[];
	achievements: string[];
	titles: string[];
}
const competitiveLookup = document.querySelector<HTMLFormElement>('#competitive-lookup');
if (competitiveLookup) {
	const editor = document.querySelector<HTMLFormElement>('#competitive-editor')!;
	const user = document.querySelector<HTMLSelectElement>('#competitive-user')!;
	const competitiveStatus = document.querySelector<HTMLElement>('#competitive-status')!;
	const loadAccounts = document.querySelector<HTMLButtonElement>('#competitive-accounts')!;
	const origin = editor.querySelector<HTMLSelectElement>('select[name=origin]')!;
	const badges = editor.querySelector('#competitive-badges .badge-regions-grid')!;
	const hall = editor.querySelector('#competitive-hall')!;
	const regions = ['Kanto', 'Johto', 'Hoenn', 'Sinnoh', 'Unova', 'Kalos', 'Alola', 'Galar', 'Hisui', 'Paldea'];
	const selectAll = copaInput('badge-select-all');
	const checkboxes = regions.map(region => {
		origin.add(new Option(region, region));
		const label = document.createElement('label');
		const checkbox = document.createElement('input');
		checkbox.type = 'checkbox';
		checkbox.name = 'completed';
		checkbox.value = region;
		label.append(checkbox, region);
		badges.append(label);
		return checkbox;
	});
	const updateSelectAll = () => {
		const checked = checkboxes.filter(checkbox => checkbox.checked).length;
		selectAll.checked = checked === checkboxes.length;
		selectAll.indeterminate = checked > 0 && checked < checkboxes.length;
	};
	for (const checkbox of checkboxes) checkbox.onchange = updateSelectAll;
	selectAll.onchange = () => {
		for (const checkbox of checkboxes) checkbox.checked = selectAll.checked;
	};

	type SpeciesChoice = { id: string, name: string, sprite: string };
	let catalog: SpeciesChoice[] = [];
	let localSprites: Record<string, unknown> = {};
	const speciesID = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, '');
	const findSpecies = (value: string) => catalog.find(entry => entry.id === speciesID(value));
	const sprite = (image: HTMLImageElement, entry: SpeciesChoice, shiny: boolean) => {
		const variant = shiny ? '-shiny' : '';
		const local = `partner-za/${entry.id}${variant}.png`;
		const bw = `gen5${variant}/${entry.sprite}.png`;
		image.onerror = () => {
			image.onerror = null;
			image.src = `https://play.pokemonshowdown.com/sprites/${bw}`;
		};
		image.src = Array.isArray(localSprites[local]) ? `assets/copa-rinha/${local}` :
			`https://play.pokemonshowdown.com/sprites/dex${variant}/${entry.sprite}.png`;
	};

	const slots = Array.from({ length: 6 }, (_, index) => {
		const row = document.createElement('div');
		row.className = 'competitive-slot';
		const label = document.createElement('label');
		label.textContent = `Pokémon ${index + 1}`;
		const species = document.createElement('input');
		species.maxLength = 48;
		species.autocomplete = 'off';
		label.append(species);
		const shinyLabel = document.createElement('label');
		const shiny = document.createElement('input');
		shiny.type = 'checkbox';
		shinyLabel.append(shiny, ' Shiny');
		const preview = document.createElement('img');
		preview.alt = '';
		preview.className = 'competitive-preview';
		const suggestions = document.createElement('div');
		suggestions.className = 'competitive-suggestions';
		suggestions.hidden = true;
		const updatePreview = () => {
			const entry = findSpecies(species.value);
			preview.hidden = !entry;
			if (entry) {
				sprite(preview, entry, shiny.checked);
				preview.alt = entry.name + (shiny.checked ? ' · Shiny' : '');
			}
		};
		const suggest = () => {
			const query = speciesID(species.value);
			suggestions.replaceChildren();
			const matches = query ? catalog.filter(entry => entry.id.includes(query)).slice(0, 8) : [];
			matches.forEach(entry => {
				const button = document.createElement('button');
				button.type = 'button';
				const icon = document.createElement('img');
				icon.alt = '';
				sprite(icon, entry, shiny.checked);
				button.append(icon, entry.name);
				button.onclick = () => {
					species.value = entry.name;
					species.setCustomValidity('');
					species.focus();
					suggestions.hidden = true;
					updatePreview();
				};
				suggestions.append(button);
			});
			suggestions.hidden = !matches.length;
		};
		species.oninput = () => {
			species.setCustomValidity('');
			updatePreview();
			suggest();
		};
		species.onfocus = suggest;
		shiny.onchange = updatePreview;
		row.addEventListener('focusout', event => {
			if (!row.contains(event.relatedTarget as Node | null)) suggestions.hidden = true;
		});
		row.onkeydown = event => {
			if (event.key === 'Escape') {
				species.focus();
				suggestions.hidden = true;
			}
		};
		row.append(label, shinyLabel, preview, suggestions);
		hall.append(row);
		return { species, shiny, updatePreview, suggestions };
	});
	let loaded = '';
	const field = (name: string) => editor.elements.namedItem(name) as HTMLTextAreaElement;
	const run = async (buttons: HTMLButtonElement[], work: () => Promise<void>) => {
		buttons.forEach(button => { button.disabled = true; });
		competitiveStatus.textContent = 'Processando…';
		try {
			await work();
			competitiveStatus.textContent = 'Concluído.';
		} catch (error) {
			competitiveStatus.textContent = (error as Error).message;
		} finally {
			buttons.forEach(button => { button.disabled = false; });
		}
	};
	const buttons = Array.from(competitiveLookup.querySelectorAll('button'))
		.concat(Array.from(editor.querySelectorAll('button')));
	const hideEditor = () => {
		loaded = '';
		editor.hidden = true;
	};
	user.onchange = hideEditor;
	loadAccounts.onclick = () => {
		hideEditor();
		void run(buttons, async () => {
			const { accounts } = await copaAdminRequest({ action: 'list' }) as {
				accounts: { registered: boolean, name: string }[],
			};
			user.replaceChildren(new Option('Selecione uma conta', ''));
			for (const account of accounts.filter(row => row.registered).sort((a, b) => a.name.localeCompare(b.name))) {
				user.add(new Option(account.name, account.name));
			}
		});
	};
	competitiveLookup.onsubmit = event => {
		event.preventDefault();
		const name = user.value;
		hideEditor();
		void run(buttons, async () => {
			const { profile } = await copaAdminRequest({ action: 'get-trainer', name }) as { profile: CopaAdminTrainerProfile };
			if (!catalog.length) {
				const [result, crops] = await Promise.all([
					copaAdminRequest({ action: 'trainer-species' }) as Promise<{ species: SpeciesChoice[] }>,
					fetch('assets/copa-rinha/profile-crops.json').then(response => response.json()).catch(() => ({})),
				]);
				if (!catalog.length) catalog = result.species;
				localSprites = crops;
			}
			if (user.value !== name) return;
			loaded = name;
			document.querySelector('#competitive-name')!.textContent = profile.name;
			origin.value = profile.region;
			slots.forEach(({ species, shiny, updatePreview, suggestions }, index) => {
				const slot = profile.dreamTeam[index];
				species.value = findSpecies(slot?.species || '')?.name || slot?.species || '';
				species.setCustomValidity('');
				suggestions.hidden = true;
				shiny.checked = !!slot?.shiny;
				updatePreview();
			});
			for (const checkbox of badges.querySelectorAll<HTMLInputElement>('input')) {
				checkbox.checked = profile.badges.includes(checkbox.value);
			}
			updateSelectAll();
			field('achievements').value = profile.achievements.join('\n');
			field('titles').value = profile.titles.join('\n');
			editor.hidden = false;
		});
	};
	editor.onsubmit = event => {
		event.preventDefault();
		if (!loaded || user.value !== loaded) return;
		const invalid = slots.find(({ species }) => species.value.trim() && !findSpecies(species.value));
		if (invalid) {
			invalid.species.setCustomValidity('Escolha uma espécie ou forma válida.');
			invalid.species.reportValidity();
			return;
		}
		const lines = (name: string) => field(name).value.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
		const profile = {
			region: origin.value,
			dreamTeam: slots.map(({ species, shiny }) => species.value.trim() ?
				{ species: findSpecies(species.value)!.id, shiny: shiny.checked } : null),
			badges: new FormData(editor).getAll('completed'),
			achievements: lines('achievements'),
			titles: lines('titles'),
		};
		void run(buttons, async () => { await copaAdminRequest({ action: 'save-trainer', name: loaded, profile }); });
	};
}
if (copaRecoverForm)
	copaRecoverForm.onsubmit = event => {
		event.preventDefault();
		const button = copaRecoverForm.querySelector('button')!;
		button.disabled = true;
		void copaAccountRequest('recover', {
			recovery: copaInput('recovery').value.trim(), password: copaInput('new-password').value,
		}).then(value => {
			if (value.disabled) {
				document.getElementById('admin-status')!.textContent = 'Senha redefinida. A conta continua desativada.';
				return;
			}
			localStorage.setItem('copa-rinha:account-session:v1', JSON.stringify(value));
			location.href = '/copa-rinha.html';
		}).catch(error => { document.getElementById('admin-status')!.textContent = error.message; }).then(() => {
			copaInput('new-password').value = '';
			copaInput('recovery').value = '';
			button.disabled = false;
		});
	};
