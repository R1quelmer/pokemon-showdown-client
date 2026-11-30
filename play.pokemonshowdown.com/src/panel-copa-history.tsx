/* eslint-disable no-restricted-syntax, no-restricted-globals */
import preact from "../js/lib/preact";
import { Dex } from "./battle-dex";
import type { CopaCampaign, CopaCampaignCrop, CopaCampaignPokemon } from "./copa-accounts";
import { exportCopaLegacy } from "./copa-legacy-export";
import { COPA_HISTORY_GAMES } from "./copa-history-games";

type CampaignDraft = Omit<CopaCampaign, 'number'>;
type SpriteURL = (species: ReturnType<typeof Dex.species.get>, shiny: boolean) => string;
const copaHistoryDefaultCrop = () => ({ x: 0, y: 0, zoom: 1 });
const copaHistoryGameNames = new Map(COPA_HISTORY_GAMES);
const copaHistoryGameOrder = new Map(COPA_HISTORY_GAMES.map(([id], index) => [id, index]));
const copaHistoryDate = new Intl.DateTimeFormat('pt-BR', { timeZone: 'UTC' });

function copaHistorySprite(pokemon: CopaCampaignPokemon, spriteURL: SpriteURL) {
	const species = Dex.species.get(pokemon.species);
	const { x, y, zoom } = pokemon.crop;
	return <img
		key={`${pokemon.species}-${pokemon.shiny ? 'shiny' : 'normal'}`} src={spriteURL(species, pokemon.shiny)}
		alt={species.name}
		draggable={false} style={{ transform: `translate(${x * 100}%, ${y * 100}%) scale(${zoom})` }}
	/>;
}

export class CopaCropDialog extends preact.Component<{
	title: string,
	initialCrop: CopaCampaignCrop,
	aspectRatio?: number,
	limit?: (crop: CopaCampaignCrop) => CopaCampaignCrop,
	image: (crop: CopaCampaignCrop) => preact.ComponentChild,
	close: (crop?: CopaCampaignCrop) => void,
}> {
	override state = { crop: { ...this.props.initialCrop } };
	private pointers = new Map<number, { x: number, y: number }>();
	private frame?: HTMLElement;
	override componentDidMount() {
		const dialog = this.base as HTMLDialogElement;
		dialog.oncancel = event => { event.preventDefault(); this.props.close(); };
		dialog.showModal();
	}
	override componentWillUnmount() {
		(this.base as HTMLDialogElement).close();
	}
	private setCrop(x: number, y: number, zoom: number) {
		const crop = {
			x: Math.max(-1, Math.min(1, x)), y: Math.max(-1, Math.min(1, y)),
			zoom: Math.max(1, Math.min(4, zoom)),
		};
		this.setState({ crop: this.props.limit?.(crop) || crop });
	}
	private zoomAt(x: number, y: number, multiplier: number, dx = 0, dy = 0) {
		const bounds = this.frame!.getBoundingClientRect();
		const old = this.state.crop;
		const zoom = Math.max(1, Math.min(4, old.zoom * multiplier));
		const factor = zoom / old.zoom;
		const anchorX = (x - bounds.left) / bounds.width - 0.5;
		const anchorY = (y - bounds.top) / bounds.height - 0.5;
		this.setCrop(
			anchorX + (old.x - anchorX) * factor + dx / bounds.width,
			anchorY + (old.y - anchorY) * factor + dy / bounds.height,
			zoom
		);
	}
	private start = (event: PointerEvent) => {
		if (this.pointers.size >= 2 || event.button !== 0) return;
		event.preventDefault();
		this.frame!.focus({ preventScroll: true });
		this.frame!.setPointerCapture(event.pointerId);
		this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
	};
	private move = (event: PointerEvent) => {
		const previous = this.pointers.get(event.pointerId);
		if (!previous) return;
		const next = { x: event.clientX, y: event.clientY };
		const other = Array.from(this.pointers.entries()).find(([id]) => id !== event.pointerId)?.[1];
		this.pointers.set(event.pointerId, next);
		if (other) {
			const distance = Math.hypot(previous.x - other.x, previous.y - other.y);
			if (distance < 1) return;
			this.zoomAt(
				(previous.x + other.x) / 2, (previous.y + other.y) / 2,
				Math.hypot(next.x - other.x, next.y - other.y) / distance,
				(next.x - previous.x) / 2, (next.y - previous.y) / 2
			);
			return;
		}
		const { width, height } = this.frame!.getBoundingClientRect();
		const { x, y, zoom } = this.state.crop;
		this.setCrop(x + (next.x - previous.x) / width, y + (next.y - previous.y) / height, zoom);
	};
	private end = (event: PointerEvent) => { this.pointers.delete(event.pointerId); };
	private wheel = (event: WheelEvent) => {
		event.preventDefault();
		const delta = event.deltaY * (event.deltaMode === 0 ? 1 : 16);
		this.zoomAt(event.clientX, event.clientY, Math.exp(Math.max(-1, Math.min(1, -delta * 0.002))));
	};
	private key = (event: KeyboardEvent) => {
		const { x, y, zoom } = this.state.crop;
		switch (event.key) {
		case 'ArrowLeft': this.setCrop(x - 0.03, y, zoom); break;
		case 'ArrowRight': this.setCrop(x + 0.03, y, zoom); break;
		case 'ArrowUp': this.setCrop(x, y - 0.03, zoom); break;
		case 'ArrowDown': this.setCrop(x, y + 0.03, zoom); break;
		case '+': case '=': this.setCrop(x, y, zoom * 1.1); break;
		case '-': this.setCrop(x, y, zoom / 1.1); break;
		default: return;
		}
		event.preventDefault();
		event.stopPropagation();
	};
	override render() {
		return <dialog class="copa-history-dialog" aria-label={this.props.title}>
			<h2>{this.props.title}</h2>
			<p id="copa-history-crop-help">Arraste para mover. Use a pinça ou a roda do mouse para aproximar.</p>
			<div class="copa-history-crop-stage">
				<div
					class="copa-history-frame copa-history-crop-frame" tabIndex={0} aria-describedby="copa-history-crop-help"
					style={{ aspectRatio: this.props.aspectRatio }}
					ref={element => { this.frame = element as HTMLElement | undefined; }}
					onPointerDown={this.start} onPointerMove={this.move} onPointerUp={this.end}
					onPointerCancel={this.end} onLostPointerCapture={this.end} onWheel={this.wheel} onKeyDown={this.key}
				>
					{this.props.image(this.state.crop)}
					<span class="copa-history-grid" aria-hidden="true" />
				</div>
			</div>
			<div class="copa-history-actions">
				<button type="button" class="button" onClick={() => this.props.close(this.state.crop)}>Confirmar recorte</button>
				<button type="button" class="button" onClick={() => this.props.close()}>Cancelar recorte</button>
				<button
					type="button" class="button" onClick={() => this.setState({ crop: copaHistoryDefaultCrop() })}
				>Restaurar recorte</button>
			</div>
		</dialog>;
	}
}

export class CopaCampaignHistory extends preact.Component<{
	name: string,
	color: string,
	editable: boolean,
	speciesOptions: () => string[],
	spriteURL: SpriteURL,
}> {
	override state = {
		campaigns: null as CopaCampaign[] | null,
		editing: false,
		exporting: false,
		exportError: '',
		draft: null as CampaignDraft | null,
		queries: [] as string[],
		cropSlot: null as number | null,
		error: '',
		busy: false,
	};
	private alive = true;
	override componentDidMount() { void this.load(); }
	override componentWillUnmount() { this.alive = false; }
	private async load() {
		this.setState({ error: '', busy: true });
		try {
			const campaigns = await window.CopaAccounts!.campaignHistory(this.props.name);
			if (this.alive) this.setState({ campaigns, busy: false });
		} catch (error) {
			if (this.alive) this.setState({ error: (error as Error).message, busy: false });
		}
	}
	private edit(campaign?: CopaCampaign) {
		const draft = campaign ? structuredClone(campaign) : {
			id: crypto.randomUUID(), revision: '', game: '', date: '', team: Array.from({ length: 6 }, () => null),
		};
		this.setState({
			draft, queries: draft.team.map(pokemon => pokemon ? Dex.species.get(pokemon.species).name : ''), error: '',
		});
	}
	private changeSlot(index: number, pokemon: CopaCampaignPokemon | null) {
		const draft = this.state.draft!;
		const team = draft.team.slice();
		team[index] = pokemon;
		this.setState({ draft: { ...draft, team } });
	}
	private changeSpecies(index: number, query: string) {
		const queries = this.state.queries.slice();
		queries[index] = query;
		this.setState({ queries });
		const text = query.trim();
		const species = Dex.species.get(text);
		const current = this.state.draft!.team[index];
		if (!text || !species.exists || species.num <= 0 || species.isNonstandard === 'CAP' ||
			species.isNonstandard === 'Custom' || species.tags.includes('Pokestar')) {
			this.changeSlot(index, null);
		} else if (current?.species !== species.id) {
			this.changeSlot(index, { species: species.id, shiny: false, nickname: '', crop: copaHistoryDefaultCrop() });
		}
	}
	private async save(action: 'save' | 'delete', campaign: CampaignDraft) {
		if (!this.props.editable || !this.state.editing || this.state.busy) return;
		if (action === 'save' && this.state.queries.some((name, index) => name.trim() && !campaign.team[index])) {
			this.setState({ error: 'Escolha uma espécie ou forma válida em cada vaga preenchida.' });
			return;
		}
		this.setState({ busy: true, error: '' });
		try {
			const campaigns = await window.CopaAccounts!.editCampaignHistory(this.props.name, action, campaign);
			if (this.alive) this.setState({ campaigns, draft: null, busy: false });
		} catch (error) {
			if (this.alive) this.setState({ error: (error as Error).message, busy: false });
		}
	}
	private renderEditor(draft: CampaignDraft) {
		const { busy, cropSlot } = this.state;
		const pokemon = cropSlot === null ? null : draft.team[cropSlot];
		return <>
			<form class="copa-history-editor" onSubmit={event => { event.preventDefault(); void this.save('save', draft); }}>
				<h3>{draft.revision ? 'Editar campanha' : 'Nova campanha'}</h3>
				<fieldset disabled={busy}>
					<div class="copa-history-fields">
						<label>Jogo<select
							required value={draft.game} onChange={event => this.setState({
								draft: { ...draft, game: (event.currentTarget as HTMLSelectElement).value },
							})}
						>
							<option value="" selected={!draft.game}>Selecione um jogo</option>
							{COPA_HISTORY_GAMES.map(([id, label]) =>
								<option key={id} value={id} selected={draft.game === id}>{label}</option>)}
						</select></label>
						<label>Data de conclusão <small>(opcional)</small><input
							type="date" value={draft.date} onInput={event => this.setState({
								draft: { ...draft, date: (event.currentTarget as HTMLInputElement).value },
							})}
						/></label>
					</div>
					<datalist id="copa-campaign-species">
						{this.props.speciesOptions().map(name => <option key={name} value={name} />)}
					</datalist>
					<div class="copa-history-slot-grid">
						{draft.team.map((slot, index) => <fieldset key={index}>
							<legend>Vaga {index + 1}</legend>
							<label>Espécie ou forma<input
								type="text" list="copa-campaign-species" class="textbox" value={this.state.queries[index]}
								onInput={event => this.changeSpecies(index, (event.currentTarget as HTMLInputElement).value)}
							/></label>
							{slot && <>
								<div class="copa-history-frame">{copaHistorySprite(slot, this.props.spriteURL)}</div>
								<label>Apelido <small>(opcional)</small><input
									maxLength={24} class="textbox" value={slot.nickname}
									onInput={event => this.changeSlot(index, {
										...slot, nickname: (event.currentTarget as HTMLInputElement).value,
									})}
								/></label>
								<div class="copa-history-actions">
									<label><input
										type="checkbox" checked={slot.shiny}
										onChange={event => this.changeSlot(index, {
											...slot, shiny: (event.currentTarget as HTMLInputElement).checked,
										})}
									/> Shiny</label>
									<button
										type="button" class="button" aria-label={`Editar recorte da vaga ${index + 1}`}
										onClick={() => this.setState({ cropSlot: index })}
									><i class="fa fa-crop" aria-hidden /> Recorte</button>
								</div>
							</>}
						</fieldset>)}
					</div>
					<div class="copa-history-actions">
						<button class="button" type="submit">Salvar campanha</button>
						<button class="button" type="button" onClick={() => this.setState({ draft: null, error: '' })}>Cancelar</button>
					</div>
				</fieldset>
			</form>
			{pokemon && cropSlot !== null && <CopaCropDialog
				title="Enquadrar sprite" initialCrop={pokemon.crop}
				image={crop => copaHistorySprite({ ...pokemon, crop }, this.props.spriteURL)}
				close={crop => {
					if (crop) this.changeSlot(cropSlot, { ...pokemon, crop });
					this.setState({ cropSlot: null });
				}}
			/>}
		</>;
	}
	private async download(ordered: CopaCampaign[], gameCounts: Map<string, number>) {
		if (this.state.exporting) return;
		this.setState({ exporting: true, exportError: '' });
		try {
			const rows = ordered.map(campaign => ({
				game: copaHistoryGameNames.get(campaign.game) || campaign.game,
				number: (gameCounts.get(campaign.game) || 0) > 1 ? campaign.number : undefined,
				team: campaign.team.map(pokemon => {
					if (!pokemon) return null;
					const species = Dex.species.get(pokemon.species);
					return { ...pokemon, name: pokemon.nickname || species.name, species: species.name,
						url: this.props.spriteURL(species, pokemon.shiny) };
				}),
			}));
			const png = await exportCopaLegacy(this.props.name, this.props.color, rows);
			if (!this.alive) return;
			const url = URL.createObjectURL(png);
			const link = document.createElement('a');
			link.href = url;
			link.download = `legado-${this.props.name}.png`;
			document.body.append(link);
			link.click();
			link.remove();
			window.setTimeout(() => URL.revokeObjectURL(url), 30000);
		} catch (error) {
			if (this.alive) this.setState({ exportError: (error as Error).message });
		} finally {
			if (this.alive) this.setState({ exporting: false });
		}
	}

	private renderCampaign(campaign: CopaCampaign, showNumber: boolean) {
		const { busy, draft, editing } = this.state;
		return <tr key={campaign.id}>
			<th scope="row">
				<span class="copa-history-game">
					{copaHistoryGameNames.get(campaign.game) || campaign.game}{showNumber && <span> #{campaign.number}</span>}
				</span>
				{campaign.date && <time dateTime={campaign.date}>{copaHistoryDate.format(new Date(campaign.date))}</time>}
				{this.props.editable && editing && <div class="copa-history-actions">
					<button class="button" type="button" disabled={busy || !!draft} onClick={() => this.edit(campaign)}>Editar</button>
					<button
						class="button" type="button" disabled={busy || !!draft}
						onClick={() => {
							if (window.confirm('Excluir esta campanha do seu histórico?')) void this.save('delete', campaign);
						}}
					>Excluir</button>
				</div>}
			</th>
			{campaign.team.map((pokemon, index) => <td key={index}>
				<div class={`copa-history-card${pokemon ? '' : ' copa-history-card-empty'}`}>
					<div class="copa-history-frame">
						{pokemon && copaHistorySprite(pokemon, this.props.spriteURL)}
						{pokemon?.shiny && <span class="copa-history-shiny" title="Shiny" aria-label="Shiny">★</span>}
					</div>
					{pokemon && <div class="copa-history-card-name">
						{pokemon.nickname || Dex.species.get(pokemon.species).name}
					</div>}
				</div>
			</td>)}
		</tr>;
	}
	override render() {
		const { campaigns, draft, busy, error, editing, exporting, exportError } = this.state;
		const gameCounts = new Map<string, number>();
		for (const campaign of campaigns || []) {
			gameCounts.set(campaign.game, (gameCounts.get(campaign.game) || 0) + 1);
		}
		const ordered = campaigns?.slice().sort((a, b) =>
			(copaHistoryGameOrder.get(a.game) ?? Infinity) - (copaHistoryGameOrder.get(b.game) ?? Infinity) ||
			a.number - b.number);
		return <div
			class="copa-campaign-history" aria-busy={busy}
			onClick={event => event.stopPropagation()}
		>
			<div class="copa-history-heading">
				<h2>Legado</h2>
				{campaigns && this.props.editable && (editing ? <div class="copa-history-actions">
					<button
						class="button" type="button" disabled={busy || !!draft} onClick={() => this.edit()}
					>Adicionar campanha</button>
					<button
						class="button" type="button" disabled={busy}
						onClick={() => {
							if (draft && !window.confirm('Descartar a campanha não salva e concluir a edição?')) return;
							this.setState({ editing: false, draft: null, error: '' });
						}}
					>Concluir edição</button>
				</div> : <button
					class="button" type="button" disabled={busy} onClick={() => this.setState({ editing: true })}
				>Editar campanhas</button>)}
			</div>
			{error && <p role="alert">{error}</p>}
			{!campaigns && busy && <p role="status">Carregando histórico…</p>}
			{!campaigns && !busy && <button
				class="button" type="button" onClick={() => { void this.load(); }}
			>Tentar novamente</button>}
			{draft && editing && this.props.editable && this.renderEditor(draft)}
			{ordered?.length ? <div class="copa-history-table-scroll" tabIndex={0} role="region" aria-label="Campanhas">
				<table aria-label="Times das campanhas">
					<tbody>{ordered.map(campaign => this.renderCampaign(campaign, (gameCounts.get(campaign.game) || 0) > 1))}</tbody>
				</table>
			</div> : campaigns && !draft && <p>Nenhuma campanha registrada.</p>}
			{!!ordered?.length && <footer class="copa-history-actions">
				<button type="button" class="button" disabled={exporting} onClick={() => { void this.download(ordered, gameCounts); }}>
					{exporting ? 'Gerando imagem…' : 'Baixar imagem do legado'}
				</button>
				{exportError && <p role="alert">{exportError}</p>}
			</footer>}
		</div>;
	}
}
