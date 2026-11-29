/* eslint-disable no-restricted-globals, no-restricted-syntax */
import preact from "../js/lib/preact";
import { toID } from "./battle-dex";
import { BattleLog } from "./battle-log";
import { Config, PS } from "./client-main";
import { PSRoomPanel, PSPanelWrapper } from "./panels";
import { CopaAccounts } from "./copa-accounts";
import { copaNicknameHex } from "./copa-online";

type CopaPair<T> = [T, T];
interface CopaMatch {
	players: CopaPair<string>;
	score: CopaPair<number | null>;
	winner: string;
}
interface CopaDirectMatch extends CopaMatch {
	balance: CopaPair<number | null>;
}
interface CopaTournament {
	id: string;
	revision: string;
	name: string;
	season: string;
	startsAt: string;
	status: 'scheduled' | 'active' | 'closed';
	direct: CopaDirectMatch[];
	tiebreak: string;
	tieOrder: string[];
	qualified: string[];
	bracket: CopaMatch[];
}
interface CopaTournamentMember {
	id: string;
	name: string;
	nicknameColor?: string;
	photoVersion?: string;
}
const COPA_TOURNAMENT_STATUS = { scheduled: 'Programados', active: 'Ativos', closed: 'Encerrados' };
const COPA_ROUNDS = ['Quartas de final', 'Semifinais', 'Final'];
const COPA_DEFAULT_PHOTO = 'assets/copa-rinha/mascotes/poliwhirl.png';
const copaTournamentDate = new Intl.DateTimeFormat('pt-BR', {
	day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit',
});

function newCopaMatch(): CopaMatch {
	return { players: ['', ''], score: [null, null], winner: '' };
}
function newCopaTournament(): CopaTournament {
	return {
		id: '', revision: '', name: '', season: '', startsAt: '', status: 'scheduled',
		direct: Array.from({ length: 10 }, () => ({ ...newCopaMatch(), balance: [null, null] })),
		tiebreak: '', tieOrder: [], qualified: [], bracket: Array.from({ length: 7 }, newCopaMatch),
	};
}
function copaLocalDate(value: string) {
	if (!value) return '';
	const date = new Date(value);
	return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

function CopaTournamentPhoto({ id, revision }: { id: string, revision?: string }) {
	const src = revision ? `${CopaAccounts.photoURL(id)}?v=${encodeURIComponent(revision)}` : COPA_DEFAULT_PHOTO;
	return <img
		key={src} class={`copa-tournament-photo${revision ? '' : ' fallback'}`} src={src} alt="" ref={element => {
			const img = element as HTMLImageElement | null;
			if (!img || !revision) return;
			img.onerror = () => {
				img.onerror = null;
				img.classList.add('fallback');
				img.src = COPA_DEFAULT_PHOTO;
			};
		}}
	/>;
}

class CopaTournamentPanel extends PSRoomPanel {
	static readonly id = 'copatorneios';
	static readonly title = 'Torneios';
	static readonly routes = ['copatorneios'];
	static readonly location = 'left';
	private catalog: CopaTournament[] = [];
	private members = new Map<string, CopaTournamentMember>();
	private selected = '';
	private stage: 'direct' | 'bracket' = 'direct';
	private status: CopaTournament['status'] = 'active';
	private adminKey = '';
	private draft?: CopaTournament;
	private editStage: 'direct' | 'standings' | 'bracket' = 'direct';
	private timer?: ReturnType<typeof setTimeout>;
	private listening = false;
	private fetching = false;
	private catalogGeneration = 0;
	private saving = false;
	private loading = true;
	private loadError = '';
	private message = '';

	override componentDidMount() {
		super.componentDidMount();
		if (!Config.copaRinhaLocalNames) return;
		this.listening = true;
		document.addEventListener('visibilitychange', this.onVisibility);
		void this.refresh();
	}
	override componentWillUnmount() {
		this.listening = false;
		document.removeEventListener('visibilitychange', this.onVisibility);
		clearTimeout(this.timer);
		super.componentWillUnmount();
	}
	private onVisibility = () => {
		if (!document.hidden) void this.refresh();
	};
	private async refresh() {
		if (!this.listening || document.hidden || this.fetching) return;
		clearTimeout(this.timer);
		this.fetching = true;
		const generation = this.catalogGeneration;
		try {
			const { tournaments, members } = await CopaAccounts.tournamentCatalog();
			if (generation !== this.catalogGeneration) return;
			if (this.loading) this.status = tournaments.find((entry: CopaTournament) => entry.status === 'active') ?
				'active' : tournaments[0]?.status || 'scheduled';
			this.catalog = tournaments;
			this.members = new Map(members.map((entry: CopaTournamentMember) => [entry.id, entry]));
			this.loadError = '';
		} catch (error) {
			this.loadError = (error as Error).message;
		} finally {
			this.loading = false;
			this.fetching = false;
			if (this.listening) {
				this.timer = setTimeout(() => { void this.refresh(); }, 5000);
				this.forceUpdate();
			}
		}
	}
	private async admin(ev: Event) {
		ev.preventDefault();
		if (this.saving) return;
		const input = (ev.currentTarget as HTMLFormElement).elements.namedItem('key') as HTMLInputElement;
		const key = input.value;
		input.value = '';
		this.saving = true;
		this.message = '';
		this.forceUpdate();
		try {
			await CopaAccounts.tournamentAdmin(key);
			this.adminKey = key;
		} catch (error) {
			this.message = (error as Error).message;
		} finally {
			this.saving = false;
			if (this.listening) this.forceUpdate();
		}
	}
	private async save(ev: Event) {
		ev.preventDefault();
		if (this.saving || !this.draft) return;
		this.saving = true;
		this.message = '';
		this.forceUpdate();
		try {
			const saved: CopaTournament = await CopaAccounts.tournamentAdmin(this.adminKey, this.draft);
			this.catalogGeneration++;
			this.catalog = [saved, ...this.catalog.filter(entry => entry.id !== saved.id)];
			this.draft = undefined;
			this.status = saved.status;
			this.selected = saved.id;
			this.message = 'Campeonato salvo.';
			await this.refresh();
		} catch (error) {
			this.message = (error as Error).message;
		} finally {
			this.saving = false;
			if (this.listening) this.forceUpdate();
		}
	}
	private startEdit(entry?: CopaTournament) {
		this.draft = entry ? structuredClone(entry) : newCopaTournament();
		this.editStage = this.stage;
		this.message = '';
		this.forceUpdate();
	}
	private player(id: string, winner = false) {
		const member = this.members.get(id);
		if (!id) return <span class="copa-tournament-player vacant">Vaga aberta</span>;
		if (!member) return <span class="copa-tournament-player vacant">Conta indisponível</span>;
		const color = copaNicknameHex(member.nicknameColor) ?? BattleLog.usernameColor(toID(id));
		return <a
			class={`copa-tournament-player${winner ? ' won' : ''}`}
			href={`copatrainer-${id}`} style={{ color }}
		>
			<CopaTournamentPhoto id={id} revision={member.photoVersion} /><span>{member.name}</span>
		</a>;
	}
	private standings(entry: CopaTournament) {
		const rows: { id: string, balance: number | null }[] = [];
		entry.direct.forEach(match => {
			match.players.forEach((id, slot) => { if (id) rows.push({ id, balance: match.balance[slot] }); });
		});
		const tieRank = (id: string) => {
			const index = entry.tieOrder.indexOf(id);
			return index < 0 ? Infinity : index;
		};
		rows.sort((a, b) => (b.balance ?? -Infinity) - (a.balance ?? -Infinity) || tieRank(a.id) - tieRank(b.id));
		if (!rows.length) return null;
		return <section class="copa-tournament-standings">
			<h3>Classificação geral</h3>
			{entry.tiebreak && <p>Desempate · {entry.tiebreak}</p>}
			<table>
				<thead><tr><th>Participante</th><th>Saldo</th><th>Situação</th></tr></thead>
				<tbody>{rows.map(({ id, balance }) => <tr key={id} class={entry.qualified.includes(id) ? 'qualified' : ''}>
					<td>{this.player(id)}</td><td>{balance ?? '—'}</td>
					<td>{entry.qualified.includes(id) ? 'Classificado' : '—'}</td>
				</tr>)}</tbody>
			</table>
		</section>;
	}
	private directStage(entry: CopaTournament) {
		return <>
			<div class="copa-tournament-stage"><h3>Confronto direto</h3><p>20 vagas · 10 confrontos · jogo único</p></div>
			<div class="copa-tournament-direct-labels" aria-hidden="true">
				<span>Saldo</span><span>Placar</span><span>Saldo</span>
			</div>
			<div class="copa-tournament-direct">
				{entry.direct.map((match, index) => <div
					key={index} class={match.winner ? 'completed' : ''} role="group"
					aria-label={`Confronto ${index + 1}${match.winner ? ' concluído' : ''}`}
				>
					<span aria-label="Saldo">{match.balance[0] ?? '—'}</span>
					{this.player(match.players[0], !!match.winner && match.winner === match.players[0])}
					<strong aria-label="Placar">{match.score[0] ?? '–'}</strong><span>×</span>
					<strong aria-label="Placar">{match.score[1] ?? '–'}</strong>
					{this.player(match.players[1], !!match.winner && match.winner === match.players[1])}
					<span aria-label="Saldo">{match.balance[1] ?? '—'}</span>
				</div>)}
			</div>
			{this.standings(entry)}
		</>;
	}
	private bracketStage(entry: CopaTournament) {
		return <>
			<div class="copa-tournament-stage"><h3>Mata-mata</h3><p>8 vagas · quartas, semifinais e final</p></div>
			<div class="copa-tournament-bracket">
				{[[0, 4], [4, 6], [6, 7]].map(([start, end], round) => <section key={start}>
					<h4>{COPA_ROUNDS[round]}</h4>
					<div>{entry.bracket.slice(start, end).map((match, index) => <article
						key={index} class={match.winner ? 'completed' : ''}
					>
						{match.players.map((id, slot) => <div key={slot}>
							{this.player(id, !!match.winner && match.winner === id)}
							<strong>{match.score[slot] ?? '–'}</strong>
						</div>)}
					</article>)}</div>
				</section>)}
			</div>
			<div class="copa-tournament-champion"><h4>Campeão</h4>
				{entry.bracket[6].winner ? this.player(entry.bracket[6].winner, true) : <span>A definir</span>}
			</div>
		</>;
	}
	private matchEditor(match: CopaMatch, label: string, balance?: CopaPair<number | null>, direct?: CopaTournament) {
		const options = Array.from(this.members.values()).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
		const numeric = (values: CopaPair<number | null>, slot: 0 | 1, name: string, min: number) =>
			<label>{name}<input
				type="number" min={min} max="9999" step="1" value={values[slot] ?? ''} onInput={ev => {
					const val = (ev.currentTarget as HTMLInputElement).valueAsNumber;
					values[slot] = Number.isFinite(val) ? val : null;
				}}
			/></label>;
		return <fieldset class="copa-tournament-match-editor">
			<legend>{label}</legend>
			{([0, 1] as const).map(slot => <div key={slot}>
				<label>Participante {slot + 1}<select
					aria-label={`Participante ${slot + 1}`} value={match.players[slot]} onChange={ev => {
						match.players[slot] = (ev.currentTarget as HTMLSelectElement).value;
						match.score = [null, null];
						match.winner = '';
						if (balance) balance[0] = balance[1] = null;
						if (direct) {
							const entrants = ([] as string[]).concat(...direct.direct.map(item => item.players));
							direct.qualified = direct.qualified.filter(id => entrants.includes(id));
							direct.tieOrder = direct.tieOrder.filter(id => entrants.includes(id));
						}
						this.forceUpdate();
					}}
				>
					<option value="" selected={!match.players[slot]}>Vaga aberta</option>
					{!this.members.has(match.players[slot]) && match.players[slot] &&
						<option value={match.players[slot]} selected>Conta indisponível</option>}
					{options.map(member => <option
						value={member.id} key={member.id}
						selected={match.players[slot] === member.id}
					>{member.name}</option>)}
				</select></label>
				{numeric(match.score, slot, 'Placar', 0)}
				{balance && numeric(balance, slot, 'Saldo', -9999)}
			</div>)}
			<label>Resultado confirmado<select
				value={match.winner} onChange={ev => {
					match.winner = (ev.currentTarget as HTMLSelectElement).value;
					this.forceUpdate();
				}}
			>
				<option value="" selected={!match.winner}>Pendente</option>
				{match.players.filter(Boolean).map(id => <option key={id} value={id} selected={match.winner === id}>
					{this.members.get(id)?.name || id}
				</option>)}
			</select></label>
		</fieldset>;
	}
	private editor(entry: CopaTournament) {
		const ids = Array.from(new Set(([] as string[]).concat(...entry.direct.map(match => match.players)).filter(Boolean)));
		return <form class="copa-tournament-editor" onSubmit={ev => { void this.save(ev); }}>
			<h3>{entry.id ? 'Editar campeonato' : 'Novo campeonato'}</h3>
			<fieldset disabled={this.saving}>
				<div class="copa-tournament-fields">
					<label>Nome<input
						required maxLength={90} value={entry.name} onInput={ev => {
							entry.name = (ev.currentTarget as HTMLInputElement).value;
						}}
					/></label>
					<label>Temporada<input
						required maxLength={50} value={entry.season} onInput={ev => {
							entry.season = (ev.currentTarget as HTMLInputElement).value;
						}}
					/></label>
					<label>Data e horário local<input
						type="datetime-local" required value={copaLocalDate(entry.startsAt)} onInput={ev => {
							const value = (ev.currentTarget as HTMLInputElement).value;
							entry.startsAt = value ? new Date(value).toISOString() : '';
						}}
					/></label>
					<label>Situação<select
						value={entry.status} onChange={ev => {
							entry.status = (ev.currentTarget as HTMLSelectElement).value as CopaTournament['status'];
						}}
					>
						<option value="scheduled" selected={entry.status === 'scheduled'}>Programado</option>
						<option value="active" selected={entry.status === 'active'}>Ativo</option>
						<option value="closed" selected={entry.status === 'closed'}>Encerrado</option>
					</select></label>
				</div>
				<nav class="copa-tournament-toolbar" aria-label="Seções do editor">
					{(['direct', 'standings', 'bracket'] as const).map((stage, index) =>
						<button
							type="button" key={stage} aria-pressed={this.editStage === stage} onClick={() => {
								this.editStage = stage;
								this.forceUpdate();
							}}
						>{['Confronto direto', 'Classificação', 'Mata-mata'][index]}</button>)}
				</nav>
				{this.editStage === 'direct' && <>
					<h4>Confronto direto</h4>
					<div class="copa-tournament-fields">
						{entry.direct.map((match, i) => this.matchEditor(match, `Confronto ${i + 1}`, match.balance, entry))}
					</div></>}
				{this.editStage === 'standings' && <>
					<h4>Classificação e desempate</h4>
					<label>Critério de desempate<input
						maxLength={300} value={entry.tiebreak} onInput={ev => {
							entry.tiebreak = (ev.currentTarget as HTMLInputElement).value;
						}}
					/></label>
					{ids.length > 0 && <div class="copa-tournament-fields">
						{ids.map(id => <div key={id} class="copa-tournament-seed">
							<strong>{this.members.get(id)?.name || id}</strong>
							<label><input
								type="checkbox" checked={entry.qualified.includes(id)}
								disabled={entry.qualified.length === 8 && !entry.qualified.includes(id)}
								onChange={ev => {
									entry.qualified = (ev.currentTarget as HTMLInputElement).checked ?
										[...entry.qualified, id] : entry.qualified.filter(current => current !== id);
									this.forceUpdate();
								}}
							/> Classificado</label>
							<label>Ordem de desempate <select
								value={entry.tieOrder.includes(id) ? entry.tieOrder.indexOf(id) + 1 : ''} onChange={ev => {
									const rank = Number((ev.currentTarget as HTMLSelectElement).value);
									entry.tieOrder = entry.tieOrder.filter(current => current !== id);
									if (rank) entry.tieOrder.splice(rank - 1, 0, id);
									this.forceUpdate();
								}}
							>
								<option value="">Sem ordem definida</option>
								{Array.from({ length: entry.tieOrder.length + (entry.tieOrder.includes(id) ? 0 : 1) }, (_, i) =>
									<option key={i} value={i + 1}>{i + 1}</option>)}
							</select></label>
						</div>)}
					</div>}</>}
				{this.editStage === 'bracket' && <>
					<h4>Mata-mata</h4>
					<button
						type="button" class="button" disabled={entry.qualified.length !== 8} onClick={() => {
							if (!window.confirm('Importar os oito classificados nas quartas e limpar a chave atual?')) return;
							entry.bracket = Array.from({ length: 7 }, newCopaMatch);
							entry.bracket.slice(0, 4).forEach((match, index) => {
								match.players = [entry.qualified[index * 2], entry.qualified[index * 2 + 1]];
							});
							this.forceUpdate();
						}}
					>Importar classificados</button>
					<div class="copa-tournament-fields">
						{entry.bracket.map((match, index) => this.matchEditor(match, index < 4 ?
							`Quartas · ${index + 1}` : index < 6 ? `Semifinal · ${index - 3}` : 'Final'))}
					</div></>}
				<div class="copa-tournament-toolbar copa-tournament-save">
					<button class="button" type="submit">Salvar campeonato</button>
					<button class="button" type="button" onClick={() => { this.draft = undefined; this.forceUpdate(); }}>Cancelar</button>
				</div>
			</fieldset>
		</form>;
	}
	override render() {
		if (!Config.copaRinhaLocalNames) return <PSPanelWrapper room={this.props.room}>{null}</PSPanelWrapper>;
		const list = this.catalog.filter(entry => entry.status === this.status);
		const current = list.find(entry => entry.id === this.selected) || list[0];
		return <PSPanelWrapper room={this.props.room} fullSize>
			<main class="copa-tournament"><div class="copa-tournament-inner">
				<header class="copa-tournament-header">
					<img src="assets/copa-rinha/logo.png" alt="Copa Rinha" />
					<h1>Torneios</h1>
				</header>
				<nav class="copa-tournament-toolbar" aria-label="Situação do campeonato">
					{(Object.keys(COPA_TOURNAMENT_STATUS) as CopaTournament['status'][]).map(status =>
						<button
							type="button" key={status} aria-pressed={status === this.status} onClick={() => {
								this.status = status;
								this.forceUpdate();
							}}
						>{COPA_TOURNAMENT_STATUS[status]}</button>)}
				</nav>
				{this.loadError && <p role="alert">{this.loadError}</p>}
				{this.loading && <p role="status">Carregando campeonatos…</p>}
				<section class="copa-tournament-admin">
					{this.adminKey ? <>
						{this.draft ? this.editor(this.draft) : <div class="copa-tournament-toolbar">
							<button type="button" class="button" onClick={() => this.startEdit()}>Criar campeonato</button>
							{current && <button type="button" class="button" onClick={() => this.startEdit(current)}>Editar campeonato</button>}
							<button
								type="button" class="button" onClick={() => {
									this.adminKey = ''; this.message = ''; this.forceUpdate();
								}}
							>Sair da administração</button>
						</div>}
					</> : <details><summary>Administração</summary>
						<form class="copa-tournament-toolbar" onSubmit={ev => { void this.admin(ev); }}>
							<label>Chave administrativa <input type="password" name="key" required autocomplete="off" /></label>
							<button type="submit" class="button" disabled={this.saving}>Entrar</button>
						</form>
					</details>}
					{this.message && <p role="status" aria-live="polite">{this.message}</p>}
				</section>
				{current && !this.draft ? <>
					{list.length > 1 && <label>Campeonato <select
						value={current.id} onChange={ev => {
							this.selected = (ev.currentTarget as HTMLSelectElement).value;
							this.forceUpdate();
						}}
					>{list.map(entry => <option key={entry.id} value={entry.id}>{entry.name}</option>)}</select></label>}
					<div class="copa-tournament-event"><h2>{current.name}</h2>
						<p>{current.season} · {copaTournamentDate.format(new Date(current.startsAt))}</p></div>
					<nav class="copa-tournament-toolbar" aria-label="Etapa do campeonato">
						<button
							type="button" aria-pressed={this.stage === 'direct'} onClick={() => {
								this.stage = 'direct'; this.forceUpdate();
							}}
						>Confronto direto</button>
						<button
							type="button" aria-pressed={this.stage === 'bracket'} onClick={() => {
								this.stage = 'bracket'; this.forceUpdate();
							}}
						>Mata-mata</button>
					</nav>
					{this.stage === 'direct' ? this.directStage(current) : this.bracketStage(current)}
				</> : !this.draft && !this.loading && !this.loadError && <p>Nenhum campeonato nesta situação.</p>}
			</div></main>
		</PSPanelWrapper>;
	}
}
PS.addRoomType(CopaTournamentPanel);

export class CopaTournamentPhotoEditor extends preact.Component<{ id: string, revision?: string }> {
	override state = { pending: false, message: '', preview: '', x: 50, y: 50, zoom: 100, revision: this.props.revision };
	private bitmap?: ImageBitmap;
	private mounted = true;
	override componentWillUnmount() {
		this.mounted = false;
		this.bitmap?.close();
	}
	private async load(ev: Event) {
		const input = ev.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		input.value = '';
		if (!file) return;
		this.bitmap?.close();
		this.bitmap = undefined;
		this.setState({ pending: true, preview: '', message: '' });
		try {
			if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 15 * 1024 * 1024) {
				throw new Error('Escolha um JPEG, PNG ou WebP de até 15 MiB.');
			}
			const bitmap = await createImageBitmap(file);
			if (!this.mounted || bitmap.width * bitmap.height > 32000000) {
				bitmap.close();
				throw new Error('Escolha uma imagem de até 32 megapixels.');
			}
			this.bitmap = bitmap;
			this.crop(50, 50, 100);
		} catch (error) {
			if (this.mounted) this.setState({ message: (error as Error).message || 'Imagem inválida.' });
		} finally {
			if (this.mounted) this.setState({ pending: false });
		}
	}
	private crop(x: number, y: number, zoom: number) {
		const bitmap = this.bitmap;
		if (!bitmap) return;
		const canvas = document.createElement('canvas');
		canvas.width = 600;
		canvas.height = 240;
		const ctx = canvas.getContext('2d')!;
		const scale = Math.max(canvas.width / bitmap.width, canvas.height / bitmap.height) * zoom / 100;
		const width = bitmap.width * scale, height = bitmap.height * scale;
		ctx.fillStyle = '#101d32';
		ctx.fillRect(0, 0, canvas.width, canvas.height);
		ctx.drawImage(bitmap, (canvas.width - width) * x / 100, (canvas.height - height) * y / 100, width, height);
		let preview = '';
		for (const quality of [0.86, 0.72, 0.56, 0.4, 0.24]) {
			preview = canvas.toDataURL('image/jpeg', quality);
			if (preview.length <= 174780) break;
		}
		this.setState({ x, y, zoom, preview, message: '' });
	}
	private async save(photo: string | null) {
		if (this.state.pending) return;
		this.setState({ pending: true, message: '' });
		try {
			const revision = await CopaAccounts.savePhoto(photo);
			if (!this.mounted) return;
			this.bitmap?.close();
			this.bitmap = undefined;
			this.setState({ revision: revision || undefined, preview: '', message: photo ? 'Foto salva.' : 'Foto removida.' });
		} catch (error) {
			if (this.mounted) this.setState({ message: (error as Error).message });
		} finally {
			if (this.mounted) this.setState({ pending: false });
		}
	}
	override render() {
		const { x, y, zoom, preview, pending, revision, message } = this.state;
		return <fieldset class="copa-tournament-photo-editor" disabled={pending}>
			<legend>Foto de torneio · 5:2</legend>
			{preview ? <img class="copa-tournament-photo" src={preview} alt="Prévia do recorte" /> :
			<CopaTournamentPhoto id={this.props.id} revision={revision} />}
			<label>Escolher foto<input
				type="file" accept="image/jpeg,image/png,image/webp"
				onChange={ev => { void this.load(ev); }}
			/></label>
			{preview && <>
				<label>Posição horizontal<input
					type="range" min="0" max="100" value={x} onInput={ev =>
						this.crop(Number((ev.currentTarget as HTMLInputElement).value), y, zoom)}
				/></label>
				<label>Posição vertical<input
					type="range" min="0" max="100" value={y} onInput={ev =>
						this.crop(x, Number((ev.currentTarget as HTMLInputElement).value), zoom)}
				/></label>
				<label>Zoom<input
					type="range" min="100" max="300" value={zoom} onInput={ev =>
						this.crop(x, y, Number((ev.currentTarget as HTMLInputElement).value))}
				/></label>
				<button type="button" class="button" onClick={() => { void this.save(preview); }}>Salvar foto</button>
				<button
					type="button" class="button" onClick={() => {
						this.bitmap?.close();
						this.bitmap = undefined;
						this.setState({ preview: '', message: '' });
					}}
				>Descartar recorte</button>
			</>}
			{revision && !preview && <button
				type="button" class="button" onClick={() => {
					if (window.confirm('Remover sua foto de torneio?')) void this.save(null);
				}}
			>Remover foto</button>}
			{message && <p role="status">{message}</p>}
		</fieldset>;
	}
}
