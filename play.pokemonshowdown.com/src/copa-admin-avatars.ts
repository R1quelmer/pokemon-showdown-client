/* eslint-disable no-restricted-syntax */
interface CopaAdminAvatar {
	id: string;
	name: string;
	revision: string;
	inUse: number;
}

async function readCopaAvatarFile(file: File) {
	if (file.size > 50_000) throw new Error('O PNG deve ter até 50 KB.');
	const bytes = new Uint8Array(await file.arrayBuffer());
	const view = new DataView(bytes.buffer);
	const chunk = (offset: number) => String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
	if (bytes.length < 33 || view.getUint32(0) !== 0x89504e47 || view.getUint32(4) !== 0x0d0a1a0a ||
		view.getUint32(8) !== 13 || chunk(8) !== 'IHDR') throw new Error('O arquivo deve ser um PNG válido.');
	if (view.getUint32(16) !== 80 || view.getUint32(20) !== 80) {
		throw new Error('O PNG deve ter exatamente 80 × 80 pixels.');
	}
	let ended = false;
	for (let offset = 8; offset + 12 <= bytes.length;) {
		const length = view.getUint32(offset);
		const end = offset + 12 + length;
		if (end > bytes.length) break;
		const kind = chunk(offset);
		if (['acTL', 'fcTL', 'fdAT'].includes(kind)) throw new Error('Envie um PNG estático, sem animação.');
		if (kind === 'IEND') {
			ended = length === 0 && end === bytes.length;
			break;
		}
		offset = end;
	}
	if (!ended) throw new Error('O arquivo deve ser um PNG válido.');
	const bitmap = await createImageBitmap(file).catch(() => { throw new Error('O arquivo deve ser um PNG válido.'); });
	try {
		const canvas = document.createElement('canvas');
		canvas.width = canvas.height = 80;
		const context = canvas.getContext('2d')!;
		context.drawImage(bitmap, 0, 0);
		const rgba = context.getImageData(0, 0, 80, 80).data;
		let transparent = false, visible = false;
		for (let index = 3; index < rgba.length; index += 4) {
			if (rgba[index]) visible = true;
			else transparent = true;
		}
		if (!transparent || !visible) throw new Error('O PNG precisa ter um sprite visível e fundo transparente.');
		return btoa(String.fromCharCode(...bytes));
	} finally {
		bitmap.close();
	}
}

function setupCopaAvatarAdmin(section: HTMLElement) {
	const field = <T extends HTMLElement>(id: string) => section.querySelector<T>(`#avatar-catalog-${id}`)!;
	const form = field<HTMLFormElement>('form');
	const id = form.elements.namedItem('id') as HTMLInputElement;
	const name = form.elements.namedItem('name') as HTMLInputElement;
	const file = form.elements.namedItem('image') as HTMLInputElement;
	const list = field('list');
	const status = field('status');
	const imageStatus = field('image-status');
	const preview = field<HTMLImageElement>('preview');
	const save = field<HTMLButtonElement>('save');
	const cancel = field<HTMLButtonElement>('cancel');
	const load = field<HTMLButtonElement>('load');
	const previous = field<HTMLButtonElement>('previous');
	const next = field<HTMLButtonElement>('next');
	const avatarURL = (avatar: CopaAdminAvatar) =>
		`https://copa-rinha-showdown.onrender.com/avatars/copa-avatar-${avatar.id}.png?v=${avatar.revision}`;

	let avatars: CopaAdminAvatar[] = [];
	let editing: CopaAdminAvatar | undefined;
	let image: string | undefined;
	let objectURL: string | undefined;
	let fileRead = 0, page = 0;
	let busy = false;
	let checking = false, invalid = false;
	const pageSize = 12;
	function syncButtons() {
		const pages = Math.ceil(avatars.length / pageSize);
		load.disabled = busy;
		previous.disabled = busy || !page;
		next.disabled = busy || page + 1 >= pages;
		id.disabled = busy;
		name.disabled = busy;
		file.disabled = busy;
		cancel.disabled = busy;
		save.disabled = busy || checking || invalid || (!editing && !image);
		for (const button of list.querySelectorAll('button')) button.disabled = busy || button.dataset.inUse === 'true';
	}
	function showPreview(src?: string) {
		if (objectURL && objectURL !== src) {
			URL.revokeObjectURL(objectURL);
			objectURL = undefined;
		}
		preview.hidden = !src;
		if (src) preview.src = src;
		else preview.removeAttribute('src');
	}
	function edit(avatar?: CopaAdminAvatar) {
		fileRead++;
		form.reset();
		editing = avatar;
		image = undefined;
		checking = invalid = false;
		imageStatus.textContent = '';
		id.value = avatar?.id || '';
		id.readOnly = !!avatar;
		name.value = avatar?.name || '';
		field('editor').textContent = avatar ? 'Editar avatar' : 'Cadastrar avatar';
		save.textContent = avatar ? 'Salvar avatar' : 'Cadastrar avatar';
		cancel.hidden = !avatar;
		showPreview(avatar ? avatarURL(avatar) : undefined);
		syncButtons();
	}
	function card(nameText: string, idText: string, src: string, note: string) {
		const element = document.createElement('article');
		element.className = 'avatar-catalog-card';
		const imageElement = document.createElement('img');
		imageElement.src = src;
		imageElement.alt = '';
		imageElement.loading = 'lazy';
		imageElement.className = 'avatar-catalog-sprite';
		const text = document.createElement('div');
		const title = document.createElement('strong');
		title.textContent = nameText;
		const details = document.createElement('small');
		details.textContent = `${idText} · ${note}`;
		text.append(title, details);
		element.append(imageElement, text);
		list.append(element);
		return element;
	}
	function render() {
		const pages = Math.ceil(avatars.length / pageSize);
		page = Math.min(page, Math.max(0, pages - 1));
		list.replaceChildren();
		if (!page) card('Oguri Cap', 'oguri-cap', 'assets/copa-rinha/avatars/oguri-cap.png', 'Avatar original da Copa');
		avatars.slice(page * pageSize, (page + 1) * pageSize).forEach(avatar => {
			const element = card(avatar.name, avatar.id, avatarURL(avatar),
				avatar.inUse ? `Em uso por ${avatar.inUse}` : 'Disponível');
			const command = document.createElement('small');
			command.textContent = `/avatar copa-avatar-${avatar.id}.png`;
			element.querySelector('div')!.append(command);
			const actions = document.createElement('div');
			actions.className = 'avatar-catalog-actions';
			const change = document.createElement('button');
			change.type = 'button';
			change.textContent = 'Editar';
			change.setAttribute('aria-label', `Editar ${avatar.name}`);
			change.onclick = () => {
				edit(avatar);
				name.focus();
			};
			const remove = document.createElement('button');
			remove.type = 'button';
			remove.textContent = 'Excluir';
			remove.setAttribute('aria-label', `Excluir ${avatar.name}`);
			remove.dataset.inUse = String(!!avatar.inUse);
			remove.onclick = () => {
				if (!window.confirm(`Excluir ${avatar.name} (${avatar.id}) do catálogo?`)) return;
				void run(async () => {
					await copaAdminRequest({
						action: 'delete-avatar', id: avatar.id, revision: avatar.revision, currentName: avatar.name,
					});
					if (editing?.id === avatar.id) edit();
					await refresh();
				}, 'Avatar removido do catálogo.');
			};
			actions.append(change, remove);
			element.append(actions);
		});
		list.hidden = false;
		form.hidden = false;
		field('pages').hidden = pages < 2;
		field('page').textContent = `${page + 1} / ${pages}`;
		syncButtons();
	}
	async function refresh() {
		const result = await copaAdminRequest({ action: 'list-avatars' });
		avatars = (result.avatars as CopaAdminAvatar[]).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
		render();
	}
	function setLoading(value: boolean) {
		busy = value;
		syncButtons();
	}
	async function run(work: () => Promise<void>, message: string) {
		if (busy) return;
		setLoading(true);
		status.textContent = 'Processando…';
		try {
			await work();
			status.textContent = message;
		} catch (error) {
			status.textContent = (error as Error).message;
		} finally {
			setLoading(false);
		}
	}
	load.onclick = () => { void run(refresh, 'Catálogo carregado.'); };
	previous.onclick = () => { page--; render(); };
	next.onclick = () => { page++; render(); };
	cancel.onclick = () => edit();
	file.onchange = () => {
		const selected = file.files?.[0];
		const current = ++fileRead;
		image = undefined;
		invalid = false;
		checking = !!selected;
		imageStatus.textContent = '';
		showPreview(editing ? avatarURL(editing) : undefined);
		syncButtons();
		if (!selected) return;
		void readCopaAvatarFile(selected).then(value => {
			if (current !== fileRead) return;
			image = value;
			objectURL = URL.createObjectURL(selected);
			showPreview(objectURL);
		}).catch(error => {
			if (current !== fileRead) return;
			invalid = true;
			imageStatus.textContent = error.message;
		}).then(() => {
			if (current !== fileRead) return;
			checking = false;
			syncButtons();
		});
	};
	form.onsubmit = event => {
		event.preventDefault();
		if (save.disabled) return;
		if (!/^[a-z0-9][a-z0-9-]{0,31}$/.test(id.value) || !name.value.trim()) {
			status.textContent = 'Informe um nome e um identificador válido de até 32 caracteres.';
			return;
		}
		if (!window.confirm(`Publicar ${name.value.trim()} (${id.value}) no catálogo de avatares?`)) return;
		void run(async () => {
			await copaAdminRequest({
				action: editing ? 'update-avatar' : 'create-avatar',
				id: id.value, name: name.value.trim(), image, revision: editing?.revision, currentName: editing?.name,
			});
			edit();
			await refresh();
		}, 'Avatar publicado.');
	};
}

const copaAvatarAdminSection = document.getElementById('avatar-catalog');
if (copaAvatarAdminSection) setupCopaAvatarAdmin(copaAvatarAdminSection);
