import preact from "../js/lib/preact";
import { toID, toRoomid, toUserid, Dex, PSUtils, TL } from "./battle-dex";
import type { ID } from "./battle-dex-data";
import { BattleLog } from "./battle-log";
import { PSLoginServer } from "./client-connection";
import { PSBackground } from "./client-core";
import {
	PS, PSRoom, Config, type PSRoomFocusOptions, type RoomOptions, type PSLoginState, type RoomID,
	type TimestampOptions, type BattleLayoutPreference,
} from "./client-main";
import { type BattleRoom } from "./panel-battle";
import { ChatUserList, PSTextarea, type ChatRoom } from "./panel-chat";
import { PSRoomPanel, PSPanelWrapper, PSView } from "./panels";
import { PSHeader } from "./panel-topbar";

import {
	COPA_REGIONS, type CopaPartner, type CopaProfile, type CopaProfileCosmetics,
	type CopaRegion, type CopaTrainer, type CopaTrainerCard,
} from "./copa-accounts";
import { copaAvatarCatalog, copaNicknameHex, parseCopaPartner } from "./copa-online";

import { CopaProfileImage, copaBannerStyle } from "./panel-copa-profile-image";

import { CopaCampaignHistory } from "./panel-copa-history";

const WARNING_SECONDS = 5;
// a function because it's evaluated before translations have loaded
function battleLayoutLabel(layout: BattleLayoutPreference): string {
	switch (layout) {
	case 'side-by-side': return TL`Side-by-side, controls below`;
	case 'side-by-side-overlay': return TL`Side-by-side, overlay controls`;
	case 'top-and-bottom': return TL`Top-and-bottom, controls below`;
	case 'top-and-bottom-overlay': return TL`Top-and-bottom, overlay controls`;
	case 'scrolling': return TL`Scrolling, controls below`;
	case 'scrolling-overlay': return TL`Scrolling, overlay controls`;
	}
}

/**
 * User popup
 */

export class UserRoom extends PSRoom {
	override readonly classType = 'user';
	userid!: ID;
	name!: string;
	isSelf!: boolean;
	constructor(options: RoomOptions) {
		super(options);
		const userid = (this.id.split('-')[1] || '') as ID;
		this.setName(options.args?.username as string || userid);
	}
	setName(name: string) {
		this.name = name;
		this.userid = toID(name);
		this.isSelf = (this.userid === PS.user.userid);
		if (/[a-zA-Z0-9]/.test(this.name.charAt(0))) this.name = ' ' + this.name;
		this.update(null);
		if (this.userid) PS.send(`/cmd userdetails ${this.userid}`);
	}
}

export class StatusEditor extends preact.Component {
	declare state: { addingStatus?: boolean, statusChanged?: boolean };
	fetchStatus() {
		if (!PS.user.userid) return;
		PS.mainmenu.makeQuery('userdetails', PS.user.userid).then(() => this.forceUpdate());
	}
	currentStatus() {
		let status = PS.mainmenu.userdetailsCache[PS.user.userid]?.status || '';
		if (status.startsWith('!')) status = status.slice(1);
		return status.replace(/^\((?:Busy|Idle)\) ?/, '');
	}
	statusLabel() {
		const status = PS.mainmenu.userdetailsCache[PS.user.userid]?.status || '';
		return /^!?(\((?:Busy|Idle)\))/.exec(status)?.[1] || '';
	}
	statusInput() {
		return this.base!.querySelector<HTMLTextAreaElement>('textarea[name=statustext]');
	}
	addStatus = (ev: Event) => {
		ev.preventDefault();
		ev.stopImmediatePropagation();
		this.setState({ addingStatus: true }, () => this.focusStatus());
	};
	focusStatus = (ev?: Event) => {
		ev?.preventDefault();
		ev?.stopImmediatePropagation();
		const input = this.statusInput();
		input?.focus();
		input?.select();
	};
	handleStatusInput = (ev: Event) => {
		const changed = (ev.currentTarget as HTMLTextAreaElement).value !== this.currentStatus();
		if (changed !== !!this.state.statusChanged) this.setState({ statusChanged: changed });
	};
	handleStatusKeyDown = (ev: KeyboardEvent) => {
		if (ev.key === 'Escape') {
			ev.preventDefault();
			ev.stopImmediatePropagation();
			this.revertStatus();
		}
	};
	revertStatus = (ev?: Event) => {
		ev?.preventDefault();
		ev?.stopImmediatePropagation();
		const input = this.statusInput();
		if (input) {
			input.value = input.defaultValue;
			input.dispatchEvent(new Event('input'));
		}
		this.setState({ addingStatus: false, statusChanged: false });
	};
	submitStatus = (ev: Event) => {
		ev.preventDefault();
		ev.stopImmediatePropagation();
		const status = (this.statusInput()?.value || '').trim();
		PS.send(status ? `/noreply /status ${status}` : `/noreply /clearstatus`);
		// optimistic update; the requery below will catch any server-side filtering
		const details = PS.mainmenu.userdetailsCache[PS.user.userid];
		if (details) {
			const awayMarkers = /^!?(?:\((?:Busy|Idle)\) ?)?/.exec(details.status || '')![0];
			details.status = awayMarkers + status;
		}
		this.setState({ addingStatus: false, statusChanged: false });
		this.fetchStatus();
	};
	override render() {
		const curStatus = this.currentStatus();
		const label = this.statusLabel();
		if (!curStatus && !this.state.addingStatus) {
			return <div>
				{label && <span class="userstatus" style="display:inline">{label}</span>} {}
				<button class="button small" onClick={this.addStatus}>{TL`[Add status]`}</button>
			</div>;
		}
		return <form onSubmit={this.submitStatus} class="statusform">
			{label && <span class="userstatus" style="display:inline">{label}</span>} {}
			<PSTextarea
				class="userstatus"
				key={curStatus} singleLine subtle name="statustext" defaultValue={curStatus}
				onInput={this.handleStatusInput} onKeyDown={this.handleStatusKeyDown}
			/> {}
			{this.state.statusChanged || this.state.addingStatus ? (
				<>
					<button class="button" type="submit">
						<strong>{curStatus ? TL`[Change]` : TL`[Add]`}</strong>
					</button> {}
					<button class="button" type="button" onClick={this.revertStatus}>
						{curStatus ? TL`[Revert]` : TL`[Cancel]`}
					</button>
				</>
			) : (
				<button class="button small" type="button" onClick={this.focusStatus} aria-label={TL`[Edit]`}>
					<i class="fa fa-pencil" aria-hidden></i>
				</button>
			)}
		</form>;
	}
}

class UserPanel extends PSRoomPanel<UserRoom> {
	static readonly id = 'user';
	static readonly routes = ['user-*', 'viewuser-*', 'users'];
	static readonly Model = UserRoom;
	static readonly location = 'popup';

	private copaProfile?: { userid: ID, details?: CopaProfile | null };

	override componentDidUpdate() {
		super.componentDidUpdate();
		const { userid, name } = this.props.room;
		if (!Config.copaRinhaLocalNames || userid === this.copaProfile?.userid) return;
		const lookup: NonNullable<UserPanel['copaProfile']> = { userid };
		this.copaProfile = lookup;
		if (!userid) return;
		void window.CopaAccounts?.profile(name.trim()).then(profile => {
			if (this.copaProfile !== lookup || this.props.room.userid !== userid) return;
			lookup.details = profile;
			this.forceUpdate();
		}, () => {});
	}

	renderUser() {
		const room = this.props.room;
		if (!room.userid) return null;
		const user = PS.mainmenu.userdetailsCache[room.userid] || {
			userid: room.userid, name: room.name.slice(1), avatar: '[loading]',
		};
		if (!user.avatar) {
			// offline; server doesn't know the actual username
			user.name = room.name;
		}
		const hideInteraction = room.id.startsWith('viewuser-');

		const group = PS.server.getGroup(room.name);
		let groupName: preact.ComponentChild = group.name || null;

		const globalGroup = PS.server.getGroup(user.group);
		let globalGroupName: preact.ComponentChild = globalGroup.name && TL`Global ${globalGroup.name}` || null;
		if (globalGroup.name === groupName) groupName = null;
		let customGroup = toID(user.customgroup) !== toID(globalGroupName || groupName) ? user.customgroup : '';

		if (group.type === 'punishment') {
			groupName = <span style="color:#777777">{groupName}</span>;
		}
		if (globalGroup.type === 'punishment') {
			globalGroupName = <span style="color:#777777">{globalGroupName}</span>;
		}

		let roomsList: preact.ComponentChild = null;
		const rooms = room.args?.copaMember && user.rooms ? undefined : user.rooms;
		if (rooms) {
			let battlebuf = [];
			let chatbuf = [];
			let privatebuf = [];
			for (let roomid in rooms) {
				if (roomid === 'global') continue;
				const curRoom = rooms[roomid];
				let roomrank: preact.ComponentChild = null;
				if (!/[A-Za-z0-9]/.test(roomid.charAt(0))) {
					roomrank = <small style="color: #888; font-size: 100%">{roomid.charAt(0)}</small>;
				}
				roomid = toRoomid(roomid);

				if (roomid.substr(0, 7) === 'battle-') {
					const p1 = curRoom.p1!.substr(1);
					const p2 = curRoom.p2!.substr(1);
					const ownBattle = (PS.user.userid === toUserid(p1) || PS.user.userid === toUserid(p2));
					const roomLink = <a
						href={`/${roomid}`} class={'ilink' + (ownBattle || roomid in PS.rooms ? ' yours' : '')}
						title={TL`${p1 || '?'} vs. ${p2 || '?'}`}
					>{roomrank}{roomid.substr(7)}</a>;
					if (curRoom.isPrivate) {
						if (privatebuf.length) privatebuf.push(', ');
						privatebuf.push(roomLink);
					} else {
						if (battlebuf.length) battlebuf.push(', ');
						battlebuf.push(roomLink);
					}
				} else {
					const roomLink = <a href={`/${roomid}`} class={'ilink' + (roomid in PS.rooms ? ' yours' : '')}>
						{roomrank}{roomid}
					</a>;
					if (curRoom.isPrivate) {
						if (privatebuf.length) privatebuf.push(", ");
						privatebuf.push(roomLink);
					} else {
						if (chatbuf.length) chatbuf.push(', ');
						chatbuf.push(roomLink);
					}
				}
			}
			if (battlebuf.length) battlebuf.unshift(<br />, <em>{TL.label(TL`Battles`)}</em>);
			if (chatbuf.length) chatbuf.unshift(<br />, <em>{TL.label(TL`Chatrooms`)}</em>);
			if (privatebuf.length) privatebuf.unshift(<br />, <em>{TL.label(TL`Private rooms`)}</em>);
			if (battlebuf.length || chatbuf.length || privatebuf.length) {
				roomsList = <small class="rooms">{battlebuf}{chatbuf}{privatebuf}</small>;
			}
		} else if (rooms === false) {
			roomsList = <strong class="offline">{TL`OFFLINE`}</strong>;
		}

		const isSelf = user.userid === PS.user.userid;
		let away = false;
		let status = null;
		if (user.status) {
			away = user.status.startsWith('!');
			status = away ? user.status.slice(1) : user.status;
		}

		const buttonbar = [];
		if (!hideInteraction) {
			buttonbar.push(isSelf ? (
				<p class="buttonbar">
					<button class="button" disabled>{TL`[Challenge]`}</button> {}
					<button class="button" data-href="dm-">{TL`[Chat self]`}</button>
				</p>
			) : !PS.user.named ? (
				<p class="buttonbar">
					<button class="button" disabled>{TL`[Challenge]`}</button> {}
					<button class="button" disabled>{TL`[Chat]`}</button> {}
					<button class="button" disabled>{'\u2026'}</button>
				</p>
			) : (
				<p class="buttonbar">
					<button class="button" data-href={`challenge-${user.userid}`}>{TL`[Challenge]`}</button> {}
					<button class="button" data-href={`dm-${user.userid}`}>{TL`[Chat]`}</button> {}
					<button class="button" data-href={`useroptions-${user.userid}-${room.parentRoomid || ''}`}>{'\u2026'}</button>
				</p>
			));
			if (isSelf) {
				buttonbar.push(
					<hr />,
					<p class="buttonbar" style="text-align: right">
						<button class="button" data-href="login"><i class="fa fa-pencil" aria-hidden></i> {TL`[Change name]`}</button> {}
						<button class="button" data-cmd="/logout"><i class="fa fa-power-off" aria-hidden></i> {TL`[Log out]`}</button>
					</p>
				);
			}
		}

		const avatar = user.avatar !== '[loading]' ? Dex.resolveAvatar(`${user.avatar || 'unknown'}`, user.userid) : null;
		const details = <>
			<strong><a
				href={Config.copaRinhaLocalNames ? `copatrainer-${user.userid}` : `//${Config.routes.users}/${user.userid}`}
				target={Config.copaRinhaLocalNames ? undefined : '_blank'}
				data-copa-name={user.userid}
				style={`color: ${away ? '#888888' : BattleLog.usernameColor(user.userid)}`}
			>
				{user.name}
			</a></strong>{!Config.copaRinhaLocalNames && <br />}
			{isSelf && !hideInteraction ? (
				<StatusEditor />
			) : status ? (
				<div class="userstatus">{status}</div>
			) : null}
			{groupName && <div class="usergroup roomgroup">{groupName}</div>}
			{globalGroupName && <div class="usergroup globalgroup">{globalGroupName}</div>}
			{customGroup && <div class="usergroup globalgroup">{customGroup}</div>}
			{!hideInteraction && roomsList}
		</>;
		if (Config.copaRinhaLocalNames) {
			const member = window.CopaRinhaPresence?.snapshot?.members?.find(row => toID(row.name) === room.userid);
			const profile = this.copaProfile?.userid === room.userid ? this.copaProfile.details : undefined;
			const partner = parseCopaPartner(profile === undefined ? member?.partner : profile?.partner);
			const liveAvatar = isSelf ? PS.user.avatar : user.avatar;
			const avatarId = String((liveAvatar !== '[loading]' && liveAvatar !== 'unknown' && liveAvatar) ||
				profile?.avatar || member?.avatar || 'unknown');
			return [<div class="copa-compact-profile userdetails">
				<CopaAvatarLink name={user.name.trim()} avatar={avatarId} partner={partner} />
				<div class="copa-compact-profile-info">{details}</div>
			</div>, buttonbar];
		}
		return [<div class="userdetails">
			{avatar && (room.isSelf ? (
				<img src={avatar} class="trainersprite yours" data-href="avatars" />
			) : (
				<img src={avatar} class="trainersprite" />
			))}
			{details}
		</div>, buttonbar];
	}

	lookup = (ev: Event) => {
		ev.preventDefault();
		ev.stopImmediatePropagation();
		const room = this.props.room;
		const username = this.base!.querySelector<HTMLInputElement>('input[name=username]')?.value;
		room.setName(username || '');
	};
	maybeReset = (ev: Event) => {
		const room = this.props.room;
		const username = this.base!.querySelector<HTMLInputElement>('input[name=username]')?.value;
		if (toID(username) !== room.userid) {
			room.setName('');
		}
	};

	override render() {
		const room = this.props.room;
		const showLookup = room.id === 'users';

		return <PSPanelWrapper room={room}><div class="pad">
			{showLookup && <form onSubmit={this.lookup} style={{ minWidth: '278px' }}>
				<label class="label">
					{TL.label(TL`Username`)}
					<input type="search" name="username" class="textbox autofocus" onInput={this.maybeReset} onChange={this.maybeReset} />
				</label>
				{!room.userid && <p class="buttonbar">
					<button type="submit" class="button"><strong>{TL`[Look up]`}</strong></button> {}
					<button name="closeRoom" class="button">{TL`[Close]`}</button>
				</p>}
				{!!room.userid && <hr />}
			</form>}

			{this.renderUser()}
		</div></PSPanelWrapper>;
	}
}

const copaProfileSilhouettes = new window.WeakMap<HTMLElement, { left: number, right: number, y: number }[]>();

function alignCopaProfilePair(frame: HTMLElement) {
	const pair = frame.parentElement;
	if (!pair) return;
	const [trainer, partner] = Array.from(pair.children) as HTMLElement[];
	if (!partner) return;
	const trainerRows = copaProfileSilhouettes.get(trainer);
	const partnerRows = copaProfileSilhouettes.get(partner);
	if (!trainerRows || !partnerRows) return;
	const battle = pair.classList.contains('copa-battle-pair');
	const gap = battle || pair.classList.contains('copa-profile-sprites') ? 6 : 3;
	const partnerOffset = (relativeScale: number) => {
		let offset = -Infinity;
		for (const a of trainerRows) {
			for (const b of partnerRows) {
				const dy = a.y - b.y * relativeScale;
				if (Math.abs(dy) >= gap) continue;
				offset = Math.max(offset, a.right - b.left * relativeScale + Math.sqrt(gap * gap - dy * dy));
			}
		}
		return offset;
	};
	const offset = partnerOffset(1);
	if (!Number.isFinite(offset)) return;
	if (!battle) {
		partner.style.marginLeft = `${Math.round(offset - trainer.offsetWidth)}px`;
		return;
	}
	// Work in untransformed CSS pixels: the battle scene can resize or start hidden.
	const trainerWidth = parseFloat(trainer.style.width);
	const partnerWidth = parseFloat(partner.style.width);
	const width = Math.max(trainerWidth, offset + partnerWidth);
	const trainerHeight = parseFloat(trainer.style.height);
	const partnerHeight = parseFloat(partner.style.height);
	const height = Math.max(trainerHeight, partnerHeight);
	// Keep the existing battle zoom for the trainer when a partner is enlarged.
	const baseScale = 1 / Number(partner.dataset.partnerScale || 1);
	const baseOffset = baseScale === 1 ? offset : partnerOffset(baseScale);
	const baseWidth = Math.max(trainerWidth, baseOffset + partnerWidth * baseScale);
	const baseHeight = Math.max(trainerHeight, partnerHeight * baseScale);
	pair.style.width = `${width}px`;
	pair.style.height = `${height}px`;
	partner.style.marginLeft = `${offset - trainerWidth}px`;
	const zoom = Math.min(1, 100 / baseWidth, 80 / baseHeight);
	const x = Number(partner.style.getPropertyValue('--copa-partner-x'));
	const y = Number(partner.style.getPropertyValue('--copa-partner-y'));
	const extraWidth = 2 * Math.max(0, Math.min(5, x / 2));
	const extraHeight = Math.max(0, -y / 2);
	const fittedZoom = partner.dataset.manualScale || x || y ?
		Math.min(zoom, 100 / (width + extraWidth), 86 / (height + extraHeight)) : zoom;
	pair.style.transform = `translateX(-50%) scale(${fittedZoom})`;
	pair.closest('.trainersprite')?.classList.add('copa-has-battle-partner');
}

type CopaSpriteCrop = [number, number, number, number, number, number, [number, number, number][]];
let copaProfileCrops: Promise<Record<string, CopaSpriteCrop>> | undefined;

const copaCatalogCrops = new window.Map<string, { expires: number, crop: Promise<CopaSpriteCrop | undefined> }>();

function copaCatalogCrop(url: string) {
	const cached = copaCatalogCrops.get(url);
	if (cached && cached.expires > Date.now()) return cached.crop;
	if (copaCatalogCrops.size >= 64) copaCatalogCrops.delete(copaCatalogCrops.keys().next().value!);
	const crop = window.fetch(`${url}?crop=1`).then(response =>
		response.ok ? response.json() as Promise<CopaSpriteCrop> : undefined
	).catch(() => undefined);
	copaCatalogCrops.set(url, { expires: Date.now() + 60000, crop });
	return crop;
}

/** Use bounds precomputed from the PNGs, independent of CDN CORS headers. */
function fitCopaProfileSprite(image: HTMLImageElement, size = 104, partnerScale = 1) {
	if (image.dataset.profileFit) return;
	image.dataset.profileFit = 'true';
	const path = new URL(image.src).pathname;
	const key = path.replace(/^.*\/sprites\//, '').replace(/^.*\/(partner-za|profile-partners)\//, '$1/')
		.replace(/^\/assets\/copa-rinha\/avatars\//, 'copa-avatars/');
	const frame = image.parentElement;
	const shinyBlaziken = key === 'profile-partners/blaziken-shiny.png';
	if (frame && (partnerScale !== 1 || shinyBlaziken)) {
		frame.dataset.partnerScale = String(partnerScale);
		const fallbackSize = frame.parentElement?.classList.contains('copa-battle-pair') ? 48 : size;
		const scaledSize = fallbackSize * partnerScale * (shinyBlaziken ? 75 / 96 : 1);
		frame.style.setProperty('--copa-partner-fallback-size', `${scaledSize}px`);
		// The normal Blaziken PNG has 10 transparent rows at the bottom of its 96px canvas.
		if (key === 'gen5/blaziken.png') {
			frame.style.setProperty('--copa-partner-fallback-top', `${scaledSize * 10 / 96}px`);
		}
	}

	const cropPromise = /^\/avatars\/copa-avatar-[a-z0-9][a-z0-9-]{0,31}\.png$/.test(path) ?
		copaCatalogCrop(image.src) : (
			(copaProfileCrops ||= window.fetch('/assets/copa-rinha/profile-crops.json').then(response => (
				response.ok ? response.json() as Promise<Record<string, CopaSpriteCrop>> : Promise.reject(new Error('Sprite crops'))
			)).catch(() => {
				copaProfileCrops = undefined;
				return {};
			})).then(crops => (crops as Record<string, CopaSpriteCrop>)[key])
		);
	void cropPromise.then(crop => {
		if (!frame || !image.isConnected || new URL(image.src).pathname !== path) return;
		if (!crop) {
			image.dataset.profileFit = 'unavailable';
			return;
		}
		const [width, height, left, right, top, bottom, rows] = crop;
		// The local shiny crop has no transparent margins. Keep the original 96px scale.
		const canvasSize = shinyBlaziken ? 96 : Math.max(width, height);
		const scale = size * partnerScale / canvasSize;
		frame.style.width = `${(right - left) * scale}px`;
		frame.style.height = `${(bottom - top) * scale}px`;
		image.style.width = `${width * scale}px`;
		image.style.height = `${height * scale}px`;
		image.style.left = `${-left * scale}px`;
		image.style.top = `${-top * scale}px`;
		frame.dataset.profileTight = 'true';
		copaProfileSilhouettes.set(frame, rows.map(([y, rowLeft, rowRight]) => ({
			left: (rowLeft - left) * scale, right: (rowRight - left) * scale, y: (y - bottom + 0.5) * scale,
		})));
		alignCopaProfilePair(frame);
	});
}

/** Copa presence uses the native popup, avatar and challenge/profile routes. */
function CopaPresenceAvatar({ name, avatar, participant, profile, size }: {
	name: string, avatar: string, participant?: string, profile?: boolean, size?: number,
}) {
	const url = Dex.resolveAvatar(avatar, participant);
	return <span class="copa-online-avatar" aria-hidden="true" key={url}>{name.charAt(0).toUpperCase()}
		<img
			key={url} src={url} alt="" width={40} height={40}
			ref={element => {
				if (!element) return;
				const image = element as HTMLImageElement;
				image.onerror = () => { image.hidden = true; };
				if (profile || size) fitCopaProfileSprite(image, size);
			}}
		/>
	</span>;
}

function CopaAvatarLink({ name, avatar, partner }: { name: string, avatar: string, partner?: CopaPartner }) {
	return <button
		type="button" class="copa-avatar-link" aria-label={`Ver perfil de ${name}`}
		onClick={ev => {
			ev.stopPropagation();
			PS.join(`copaprofile-${toID(name)}` as RoomID, {
				args: { name, avatar }, parentElem: ev.currentTarget as HTMLElement,
			});
		}}
	>{partner ? <CopaCompactPair name={name} avatar={avatar} partner={partner} /> :
		<CopaPresenceAvatar name={name} avatar={avatar} />}</button>;
}

// Local BW artwork for Z-A forms whose sprites are not consistently on the native CDN.
const COPA_ZA_PARTNER_ART = (
	'absolmegaz barbaraclemega baxcaliburmega chandeluremega chesnaughtmega chimechomega clefablemega ' +
	'crabominablemega darkraimega delphoxmega dragalgemega dragonitemega drampamega eelektrossmega emboarmega ' +
	'excadrillmega falinksmega feraligatrmega floettemega froslassmega garchompmegaz glimmoramega golisopodmega ' +
	'golurkmega greninjamega hawluchamega heatranmega lucariomegaz magearnamega malamarmega meganiummega ' +
	'meowsticfmega meowsticmmega pyroarmega raichumegax raichumegay scolipedemega scovillainmega scraftymega ' +
	'skarmorymega staraptormega starmiemega victreebelmega zeraoramega'
).split(' ');
const COPA_ZA_NORMAL_PARTNER_ART = ['tatsugiricurlymega', 'zygardemega'];

const COPA_PARTNER_SCALE: Partial<Record<string, number>> = { meowscarada: 1.18, zoroarkhisui: 1.22, blaziken: 1.18 };

function copaPartnerSpriteURL(species: ReturnType<typeof Dex.species.get>, shiny: boolean) {
	const suffix = shiny ? '-shiny' : '';
	const local = COPA_ZA_PARTNER_ART.includes(species.id) || (!shiny && COPA_ZA_NORMAL_PARTNER_ART.includes(species.id));
	return local ? `assets/copa-rinha/partner-za/${species.id}${suffix}.png` :
		`${Dex.resourcePrefix}sprites/gen5${suffix}/${species.spriteid}.png`;
}

function CopaPartnerSprite({ partner, profile, size, battle, trainer }: {
	partner?: CopaPartner, profile?: boolean, size?: number, battle?: boolean, trainer?: string,
}) {
	if (!partner) return null;
	const species = Dex.species.get(partner.species);
	if (!species.exists) return null;
	const label = species.name + (partner.shiny ? ' · Shiny' : '');
	const suffix = partner.shiny ? '-shiny' : '';
	const local = COPA_ZA_PARTNER_ART.includes(species.id) ||
		(!partner.shiny && COPA_ZA_NORMAL_PARTNER_ART.includes(species.id));
	const wanMetagross = !battle && trainer === 'wan' && species.id === 'metagross' && partner.shiny;
	const url = wanMetagross ? '/assets/copa-rinha/profile-partners/metagross-shiny.png' :
		species.id === 'blaziken' && partner.shiny ? '/assets/copa-rinha/profile-partners/blaziken-shiny.png' :
		copaPartnerSpriteURL(species, partner.shiny);
	const portraitSize = wanMetagross ? (profile ? 132 : 48) : size;
	const partnerScale = (COPA_PARTNER_SCALE[species.id] ?? 1) * (partner.scale ?? 100) / 100;
	const spriteKey = `${url}:${partnerScale}`;
	const x = partner.x || 0, y = partner.y || 0;
	return <span
		class="copa-partner-sprite" data-manual-scale={partner.scale} key={spriteKey}
		style={{ '--copa-partner-x': x, '--copa-partner-y': y }}
	>
		<img
			key={spriteKey} src={url} alt={label} title={label} ref={element => {
				if (!element) return;
				const image = element as HTMLImageElement;
				image.onerror = () => {
					image.hidden = true;
					if (battle && local && !image.dataset.spriteFallback) {
						image.dataset.spriteFallback = 'true';
						image.hidden = false;
						image.src = `${Dex.resourcePrefix}sprites/gen5${suffix}/${species.spriteid}.png`;
						const frame = image.parentElement;
						const pair = frame?.parentElement;
						if (frame && pair) {
							copaProfileSilhouettes.delete(frame);
							frame.removeAttribute('style');
							delete frame.dataset.profileTight;
							image.removeAttribute('style');
							pair.removeAttribute('style');
							delete image.dataset.profileFit;
							fitCopaProfileSprite(image, size, partnerScale);
						}
						return;
					}
					image.parentElement?.classList.add('copa-partner-missing');
				};
				if (profile || portraitSize) fitCopaProfileSprite(image, portraitSize, partnerScale);
			}}
		/>
		<small title="Sprite estático indisponível">{label}</small>
	</span>;
}

function copaPairKey(avatar: string, partner?: CopaPartner) {
	return `${avatar}:${partner?.species || ''}:${partner?.shiny ? 'shiny' : ''}:${partner?.scale ?? ''}`;
}

function CopaCompactPair({ name, avatar, partner, battle }: {
	name: string, avatar: string, partner: CopaPartner, battle?: boolean,
}) {
	return <span
		class={battle ? 'copa-battle-pair' : 'copa-directory-pair'}
		key={copaPairKey(avatar, partner)}
	>
		<CopaPresenceAvatar name={name} avatar={avatar} participant={toID(name)} size={battle ? 104 : 40} />
		<CopaPartnerSprite partner={partner} size={battle ? 104 : 38} battle={battle} trainer={toID(name)} />
	</span>;
}

// Share in-flight requests across sidebar redraws and across battles.
const copaBattleProfiles = new window.Map<string, {
	expires: number, profile: Promise<CopaProfile | null>,
}>();

const copaBattlePortraits = new window.WeakMap<HTMLButtonElement, {
	key: string, background: string, mount?: HTMLElement,
}>();

function refreshCopaBattlePortrait(button: HTMLButtonElement) {
	const accounts = window.CopaAccounts;
	const name = button.dataset.profileName;
	const avatar = button.dataset.profileAvatar;
	const portrait = button.parentElement;
	if (!accounts || !name || !avatar || !portrait || !/^[a-z0-9][a-z0-9 _]{0,17}$/i.test(name)) return;
	const id = toID(name);
	let entry = copaBattleProfiles.get(id);
	if (!entry || entry.expires <= Date.now()) {
		if (copaBattleProfiles.size >= 128) copaBattleProfiles.clear();
		entry = {
			expires: Date.now() + 30000,
			profile: accounts.profile(name).catch(() => null),
		};
		copaBattleProfiles.set(id, entry);
	}
	const pending = entry;
	void pending.profile.then(profile => {
		if (!profile || !button.isConnected || copaBattleProfiles.get(id) !== pending) return;
		const partner = parseCopaPartner(profile.partner);
		const displayAvatar = profile.avatar !== 'unknown' && profile.avatar || avatar;
		const key = `${copaPairKey(displayAvatar, partner)}:${partner?.x ?? 0}:${partner?.y ?? 0}`;
		let state = copaBattlePortraits.get(button);
		if (!state) {
			state = { key: '', background: portrait.style.backgroundImage };
			copaBattlePortraits.set(button, state);
		}
		if (state.key === key) return;
		state.key = key;
		if (partner) {
			if (!state.mount) {
				state.mount = document.createElement('span');
				portrait.insertBefore(state.mount, button);
			}
			preact.render(<CopaCompactPair name={name} avatar={displayAvatar} partner={partner} battle />, state.mount);
			portrait.classList.add('copa-has-battle-partner');
		} else {
			if (state.mount) {
				preact.render(null, state.mount);
				state.mount.remove();
				state.mount = undefined;
			}
			portrait.classList.remove('copa-has-battle-partner');
			portrait.style.backgroundImage = profile.avatar && profile.avatar !== 'unknown' ?
				`url("${Dex.resolveAvatar(displayAvatar, name)}")` : state.background;
		}
	});
}

document.addEventListener('copa-battle-sidebar', event => {
	if (Config.copaRinhaLocalNames && event.target instanceof HTMLElement) {
		event.target.querySelectorAll<HTMLButtonElement>('.copa-battle-avatar-link').forEach(refreshCopaBattlePortrait);
	}
});
document.addEventListener('copa-profile-saved', event => {
	if (!(event instanceof CustomEvent) || !Config.copaRinhaLocalNames) return;
	copaBattleProfiles.delete(event.detail);
	document.querySelectorAll<HTMLButtonElement>('.copa-battle-avatar-link').forEach(button => {
		if (toID(button.dataset.profileName) === event.detail) refreshCopaBattlePortrait(button);
	});
});
document.addEventListener('copa-presence-updated', () => {
	document.querySelectorAll<HTMLButtonElement>('.copa-battle-avatar-link').forEach(refreshCopaBattlePortrait);
});

class CopaProfilePanel extends PSRoomPanel {
	static readonly id = 'copaprofile';
	static readonly routes = ['copaprofile-*'];
	static readonly location = 'modal-popup';
	static readonly noURL = true;
	profile?: CopaProfile | null;

	override componentDidMount() {
		super.componentDidMount();
		if (!Config.copaRinhaLocalNames) return;
		const name = this.fallbackName();
		void window.CopaAccounts?.profile(name).then(profile => {
			this.profile = profile;
			this.forceUpdate();
		}, () => {
			this.profile = null;
			this.forceUpdate();
		});
	}

	fallbackName() {
		const room = this.props.room;
		const name = room.args?.name;
		return (typeof name === 'string' && name) || room.parentElem?.dataset.profileName ||
			room.id.slice('copaprofile-'.length);
	}

	override render() {
		const args = this.props.room.args;
		const name = this.profile?.name || this.fallbackName();
		const member = window.CopaRinhaPresence?.snapshot?.members?.find(row => toID(row.name) === toID(name));
		const savedAvatar = this.profile?.avatar;
		const avatar = (savedAvatar !== 'unknown' && savedAvatar) || (typeof args?.avatar === 'string' && args.avatar) ||
			this.props.room.parentElem?.dataset.profileAvatar || member?.avatar || 'unknown';
		const partner = this.profile ? parseCopaPartner(this.profile.partner) : member?.partner;
		return <PSPanelWrapper room={this.props.room} width={360}><div class="pad copa-profile">
			{Config.copaRinhaLocalNames && <>
				<h3>{name}</h3>
				<div class="copa-profile-sprites" key={copaPairKey(avatar, partner)}>
					<CopaPresenceAvatar name={name} avatar={avatar} profile />
					<CopaPartnerSprite partner={partner} profile trainer={toID(name)} />
				</div>
				{partner && <p>{Dex.species.get(partner.species).name}{partner.shiny ? ' · Shiny' : ''}</p>}
			</>}
			<button class="button autofocus" data-cmd="/close">Fechar</button>
		</div></PSPanelWrapper>;
	}
}

let copaSpeciesOptions: string[] | undefined;
function copaProfileSpeciesOptions() {
	if (copaSpeciesOptions) return copaSpeciesOptions;
	const options: Record<string, string> = {};
	for (const id of Object.keys(window.BattlePokedex || {})) {
		const entry = Dex.species.get(id);
		if (!entry.exists || entry.num <= 0 || entry.isNonstandard === 'CAP' || entry.isNonstandard === 'Custom' ||
			entry.tags.includes('Pokestar')) continue;
		options[entry.id] = entry.name;
		for (const form of entry.cosmeticFormes || []) options[toID(form)] = form;
	}
	const names = Object.values(options).sort((a, b) => a.localeCompare(b));
	if (names.length) copaSpeciesOptions = names;
	return names;
}

const COPA_TRAINER_TABS = ['Insígnias', 'Legado', 'Visão geral'] as const;
const copaDate = (value: string) => new Date(value).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
interface CopaTrainerReplay {
	id: string;
	createdAt: string;
	players: { name: string, userid: string }[];
	winner: string;
}

class CopaAvatarPicker extends preact.Component<{ avatar: string, choose: (avatar: string) => void }> {
	override state = { open: false, query: '', page: 0, names: null as string[] | null };
	private toggle = () => {
		const open = !this.state.open;
		this.setState({ open });
		if (open) void copaAvatarCatalog().then(names => this.setState({ names }));
	};
	override render() {
		const { avatar, choose } = this.props;
		const { open, query, page, names } = this.state;
		const pageSize = 24;
		const search = query.trim().toLowerCase();
		const matches = names?.filter(name => name.includes(search));
		return <section class="copa-profile-image" aria-label="Avatar">
			<h3>Avatar</h3>
			<div class="copa-editor-avatar">
				<img src={Dex.resolveAvatar(avatar)} alt="" />
				<span>{window.BattleAvatarNumbers?.[avatar] || avatar}</span>
				<button type="button" class="button" aria-expanded={open} onClick={this.toggle}>Escolher avatar</button>
			</div>
			{open && <>
				<label class="copa-editor-avatar-search"><span>Pesquisar avatar</span>
					<input
						type="search" class="textbox" value={query}
						onInput={ev => this.setState({ query: (ev.currentTarget as HTMLInputElement).value, page: 0 })}
					/>
				</label>
				{matches?.length ? <>
					<div class="copa-editor-avatar-grid">
						{matches.slice(page * pageSize, (page + 1) * pageSize).map(name => <button
							key={name} type="button" class="button" aria-pressed={name === avatar}
							onClick={() => { choose(name); this.setState({ open: false }); }}
						>
							<img src={Dex.resolveAvatar(name)} alt="" />
							<span>{name.replace(/^copa-avatar-(.+)\.png$/, '$1')}</span>
						</button>)}
					</div>
					{matches.length > pageSize && <div class="copa-trainer-actions">
						<button type="button" class="button" disabled={page === 0} onClick={() => this.setState({ page: page - 1 })}>
							Anterior
						</button>
						<button
							type="button" class="button" disabled={(page + 1) * pageSize >= matches.length}
							onClick={() => this.setState({ page: page + 1 })}
						>Próxima</button>
					</div>}
				</> : <p role="status">{names ? 'Nenhum avatar encontrado.' : 'Carregando avatares…'}</p>}
			</>}
		</section>;
	}
}

class CopaTrainerSocials extends preact.Component<{ twitter?: string, discord?: string }> {
	override state = { message: '' };

	private copyDiscord = (event: Event) => {
		event.stopPropagation();
		const discord = this.props.discord;
		if (!discord) return;
		const failed = () => this.setState({ message: 'Não foi possível copiar. Selecione o nome de usuário.' });
		if (!window.navigator.clipboard) return failed();
		void window.navigator.clipboard.writeText(discord).then(() => this.setState({ message: 'Discord copiado.' }), failed);
	};

	override render() {
		const { twitter, discord } = this.props;
		return <div class="copa-trainer-socials">
			{twitter && <a
				href={`https://x.com/${encodeURIComponent(twitter)}`} target="_blank" rel="noopener noreferrer"
				aria-label={`Twitter/X @${twitter}`} onClick={event => event.stopPropagation()}
			><i class="fa fa-twitter" aria-hidden="true" />@{twitter}</a>}
			{discord && <button type="button" aria-label={`Copiar Discord @${discord}`} onClick={this.copyDiscord}>
				<svg viewBox="0 0 24 24" aria-hidden="true">
					<path d="M5 6l4-2 1 2h4l1-2 4 2c2 3 3 6 3 10l-4 3-2-2 2-1c-4 2-8 2-12 0l2 1-2 2-4-3c0-4 1-7 3-10z
						m3.5 7.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zm7 0a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z"
					/>
				</svg>
				@{discord}
			</button>}
			{this.state.message && <span role="status">{this.state.message}</span>}
		</div>;
	}
}

class CopaTrainerPanel extends PSRoomPanel {
	static readonly id: string = 'copatrainer';
	static readonly routes = ['copatrainer-*'];
	static readonly location: 'modal-popup' | 'left' = 'modal-popup';
	static readonly noURL = true;
	private trainer?: CopaTrainer | null;
	private tab = 0;
	private badge?: CopaRegion;
	private draft?: Required<Pick<CopaTrainerCard, 'bio' | 'banner' | 'twitter' | 'discord'>> & {
		photo?: string | null,
		avatar?: string,
		species: string,
		shiny: boolean,
		scale?: number,
		x?: number,
		y?: number,
		color: string,
		partnerEdited: boolean,
		colorEdited: boolean,
	};
	private resizingPartner = false;
	private partnerDrag?: { pointer: number, left: number, top: number, x: number, y: number };

	private startPartnerDrag = (event: PointerEvent) => {
		const preview = event.currentTarget as HTMLElement;
		if (event.button !== 0 || this.partnerDrag || !(event.target instanceof HTMLElement) ||
			!event.target.closest('.copa-partner-sprite') || !this.draft || this.saving) return;
		event.preventDefault();
		preview.setPointerCapture(event.pointerId);
		this.partnerDrag = {
			pointer: event.pointerId, left: event.clientX, top: event.clientY,
			x: this.draft.x || 0, y: this.draft.y || 0,
		};
	};

	private movePartner = (event: PointerEvent) => {
		const drag = this.partnerDrag;
		if (drag?.pointer !== event.pointerId) return;
		this.positionPartner(drag.x + event.clientX - drag.left, drag.y + event.clientY - drag.top);
	};

	private endPartnerDrag = (event: PointerEvent) => {
		if (this.partnerDrag?.pointer === event.pointerId) this.partnerDrag = undefined;
	};

	private positionPartner(x: number, y: number) {
		if (!this.draft || this.saving) return;
		this.draft.x = Math.max(-2, Math.min(16, Math.round(x)));
		this.draft.y = Math.max(-16, Math.min(8, Math.round(y)));
		this.draft.partnerEdited = true;
		this.forceUpdate();
	}
	private saving = false;
	private preparingImages = new window.Set<'photo' | 'banner'>();
	private error = '';
	private replayError = '';
	private replayLoading = false;
	private replays: CopaTrainerReplay[] = [];
	private cursor: string | null | undefined;

	protected readonly editing: boolean = false;
	private userid() { return this.props.room.id.split('-')[1]; }

	override componentDidMount() {
		super.componentDidMount();
		if (Config.copaRinhaLocalNames && !this.editing) PS.send(`/cmd userdetails ${this.userid()}`);
		this.load();
	}

	private load() {
		if (!Config.copaRinhaLocalNames) return;
		void window.CopaAccounts?.trainer(this.userid()).then(trainer => {
			if (PS.rooms[this.props.room.id] !== this.props.room) return;
			this.trainer = trainer;
			if (this.editing && !this.draft) this.prepareDraft();
			if (trainer && this.props.room.title !== trainer.name) {
				this.props.room.title = trainer.name;
				PS.update();
			}
			this.forceUpdate();
		}, () => {
			this.trainer = null;
			this.error = 'Perfil temporariamente indisponível.';
			this.forceUpdate();
		});
	}

	/* eslint-disable no-restricted-syntax */
	private loadReplays = async () => {
		if (this.replayLoading || this.cursor === null) return;
		this.replayLoading = true;
		this.replayError = '';
		this.forceUpdate();
		try {
			const query = new URLSearchParams({ player: this.userid(), cursor: this.cursor || '' });
			const response = await window.fetch(`https://copa-rinha-showdown.onrender.com/copa-rinha/replays/?${query}`, {
				credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(15000),
			});
			if (!response.ok) throw new Error('Replay lookup failed');
			const page: { replays: CopaTrainerReplay[], cursor: string | null } = await response.json();
			page.replays.forEach(replay => {
				if (/^[A-Za-z0-9_-]{32}$/.test(replay.id) && replay.players.some(player => player.userid === this.userid()) &&
					!this.replays.some(entry => entry.id === replay.id)) this.replays.push(replay);
			});
			this.cursor = page.cursor;
		} catch {
			this.replayError = 'Não foi possível carregar os replays públicos.';
		} finally {
			this.replayLoading = false;
			this.forceUpdate();
		}
	};

	private prepareDraft() {
		if (!this.trainer || !window.CopaAccounts?.ownsProfile(this.trainer.name)) return;
		const { card } = this.trainer;
		const partner = parseCopaPartner(this.trainer.partner);
		this.draft = {
			bio: card?.bio || '', banner: card?.banner || '', twitter: card?.twitter || '', discord: card?.discord || '',
			species: partner ? Dex.species.get(partner.species).name : '', shiny: !!partner?.shiny, scale: partner?.scale,
			x: partner?.x, y: partner?.y,
			color: copaNicknameHex(this.trainer.nicknameColor) || '', partnerEdited: false, colorEdited: false,
		};
		this.error = '';
	}

	private openEditor = () => {
		if (!this.trainer || !window.CopaAccounts?.ownsProfile(this.trainer.name)) return;
		const returnRoom = PS.baseRoom.id;
		PS.closeAllPopups();
		PS.join(`copatraineredit-${this.userid()}` as RoomID, { args: { returnRoom } });
	};

	private returnToProfile = () => {
		const returnRoom = this.props.room.args?.returnRoom as RoomID | undefined;
		this.close();
		if (returnRoom !== undefined && PS.rooms[returnRoom]) PS.focusRoom(returnRoom);
		PS.join(`copatrainer-${this.userid()}` as RoomID);
	};

	private save = async (event: Event) => {
		event.preventDefault();
		if (!this.draft || !this.trainer || !window.CopaAccounts || this.saving || this.preparingImages.size) return;
		this.error = '';
		this.saving = true;
		this.forceUpdate();
		try {
			const { avatar, bio, banner, color, colorEdited, discord, partnerEdited, photo, species, twitter } = this.draft;
			const partner = this.draftPartner();
			if (partnerEdited && species.trim() && !partner) throw new Error('Selecione uma espécie ou forma do National Dex.');
			const cosmetics: CopaProfileCosmetics = {
				avatar, partner: partnerEdited ? partner || null : undefined,
				nicknameColor: colorEdited ? copaNicknameHex(color) || null : undefined,
			};
			if (color && !copaNicknameHex(color)) throw new Error('Escolha uma cor HEX válida com contraste suficiente.');
			const saved = await window.CopaAccounts.saveTrainer({ bio, banner, twitter, discord }, photo, cosmetics);
			this.trainer.card = saved.card;
			this.trainer.photoVersion = saved.photoVersion || undefined;
			if (PS.room === this.props.room) this.returnToProfile();
		} catch (error) {
			this.error = (error as Error).message;
		} finally {
			this.saving = false;
			this.forceUpdate();
		}
	};

	/* eslint-enable no-restricted-syntax */

	private setImageBusy(kind: 'photo' | 'banner', busy: boolean) {
		if (busy) this.preparingImages.add(kind);
		else this.preparingImages.delete(kind);
		this.forceUpdate();
	}

	private draftPartner(): CopaPartner | undefined {
		if (!this.draft?.species.trim()) return;
		const species = Dex.species.get(this.draft.species.trim());
		if (species.exists) {
			return { species: species.id, shiny: this.draft.shiny, scale: this.draft.scale, x: this.draft.x, y: this.draft.y };
		}
	}

	private renderEditor(draft: NonNullable<CopaTrainerPanel['draft']>) {
		const revision = this.trainer?.photoVersion;
		const photo = draft.photo === undefined && revision ?
			`${window.CopaAccounts!.photoURL(this.userid())}?v=${encodeURIComponent(revision)}` : draft.photo || '';
		const partner = this.draftPartner();
		const avatar = draft.avatar || (this.trainer?.avatar !== 'unknown' ? this.trainer!.avatar : String(PS.user.avatar));
		const editPartner = (changes: Partial<Pick<typeof draft, 'species' | 'shiny' | 'scale' | 'x' | 'y'>>) => {
			Object.assign(draft, changes, { partnerEdited: true });
			this.forceUpdate();
		};
		return <form class="copa-trainer-editor" onSubmit={ev => ev.preventDefault()}>
			<h2>Editar perfil</h2>
			<fieldset disabled={this.saving}>
				<CopaAvatarPicker
					avatar={avatar} choose={choice => {
						draft.avatar = choice;
						this.forceUpdate();
					}}
				/>
				<section class="copa-profile-image copa-partner-picker" aria-label="Pokémon parceiro">
					<h3>Pokémon parceiro</h3>
					<label><span>Espécie ou forma</span>
						<input
							type="text" class="textbox" list="copa-partner-species" value={draft.species}
							onInput={ev => editPartner({ species: (ev.currentTarget as HTMLInputElement).value })}
						/>
					</label>
					<datalist id="copa-partner-species">
						{copaProfileSpeciesOptions().map(name => <option value={name} key={name} />)}
					</datalist>
					<label><input
						type="checkbox" checked={draft.shiny} onChange={ev => {
							editPartner({ shiny: (ev.currentTarget as HTMLInputElement).checked });
						}}
					/> Shiny</label>
					{partner && <div class="copa-trainer-actions">
						<button
							type="button" class="button" aria-expanded={this.resizingPartner}
							onClick={() => {
								this.resizingPartner = !this.resizingPartner;
								this.forceUpdate();
							}}
						>Redimensionar parceiro</button>
						<button
							type="button" class="button"
							onClick={() => editPartner({ species: '', scale: undefined, x: undefined, y: undefined })}
						>
							Remover parceiro
						</button>
					</div>}
					{partner && this.resizingPartner && <div class="copa-partner-scale">
						<label>Tamanho do parceiro · {draft.scale === undefined ? 'Automático' : `${draft.scale}%`}
							<input
								type="range" min={50} max={150} value={draft.scale ?? 100}
								onInput={ev => editPartner({ scale: Number((ev.currentTarget as HTMLInputElement).value) })}
							/>
						</label>
						<button type="button" class="button" onClick={() => editPartner({ scale: undefined })}>
							Restaurar tamanho automático
						</button>
					</div>}
					<div
						class="copa-profile-sprites copa-editor-duo" key={copaPairKey(avatar, partner)}
						onPointerDown={this.startPartnerDrag} onPointerMove={this.movePartner}
						onPointerUp={this.endPartnerDrag} onPointerCancel={this.endPartnerDrag}
						onLostPointerCapture={this.endPartnerDrag}
					>
						<CopaPresenceAvatar name={this.trainer!.name} avatar={avatar} profile size={76} />
						<CopaPartnerSprite partner={partner} profile size={76} trainer={this.userid()} />
					</div>
					{partner && <div class="copa-trainer-actions">
						<span>Arraste o Pokémon para ajustar a posição.</span>
						<button type="button" class="button" onClick={() => this.positionPartner(0, 0)}>Restaurar posição</button>
					</div>}
				</section>
				<CopaNicknameColorPicker
					choice={draft.color} choose={choice => {
						draft.color = choice;
						draft.colorEdited = true;
						this.forceUpdate();
					}}
				/>
				<CopaProfileImage
					kind="photo" src={photo} change={src => {
						draft.photo = src;
						this.forceUpdate();
					}} busy={busy => this.setImageBusy('photo', busy)}
				/>
				<CopaProfileImage
					kind="banner" src={draft.banner} change={src => {
						draft.banner = src || '';
						this.forceUpdate();
					}} busy={busy => this.setImageBusy('banner', busy)}
				/>
				<section class="copa-profile-image copa-trainer-social-editor" aria-label="Redes sociais">
					<h3>Redes sociais</h3>
					<p>Os nomes de usuário são opcionais e ficarão visíveis no perfil público.</p>
					{([['twitter', 'Twitter/X', 16], ['discord', 'Discord', 33]] as const).map(([key, label, maxLength]) =>
						<label key={key}><span>{label}</span>
							<input
								type="text" class="textbox" value={draft[key]} placeholder="@usuario"
								maxLength={maxLength} spellcheck={false}
								onInput={ev => { draft[key] = (ev.currentTarget as HTMLInputElement).value; }}
							/>
						</label>)}
				</section>
				<label>Biografia<textarea
					class="textbox" rows={3} maxLength={360} value={draft.bio} onInput={ev => {
						draft.bio = (ev.currentTarget as HTMLTextAreaElement).value;
					}}
				/></label>
				<button
					class="button" type="button" onClick={ev => { void this.save(ev); }}
					disabled={!!this.preparingImages.size || (!!draft.color && !copaNicknameHex(draft.color))}
				>
					Salvar perfil
				</button> {}

				<button
					class="button" type="button" onClick={event => {
						event.stopPropagation();
						this.returnToProfile();
					}}
				>Cancelar</button>
			</fieldset>
			{this.error && <p role="alert">{this.error}</p>}
		</form>;
	}

	override render() {
		const userid = this.userid();
		const details = PS.mainmenu.userdetailsCache[userid];
		const sourceName = this.props.room.args?.username;
		const fallback: CopaTrainer = {
			name: details?.name?.trim() || (typeof sourceName === 'string' && sourceName.trim()) || userid,
			avatar: String((userid === PS.user.userid ? PS.user.avatar : details?.avatar) || 'unknown'),
			online: userid === PS.user.userid || !!details?.rooms,
			badges: [],
		};
		const trainer = this.trainer || (!this.editing && this.trainer === null ? fallback : null);
		const ownsProfile = !!this.trainer && window.CopaAccounts?.ownsProfile(this.trainer.name);
		const card = trainer?.card;
		const banner = this.draft?.banner ?? card?.banner;
		const savedAvatar = trainer?.avatar || 'unknown';
		const avatar = this.draft?.avatar || (savedAvatar === 'unknown' && ownsProfile ? String(PS.user.avatar) : savedAvatar);
		const partner = this.draft ? this.draftPartner() : parseCopaPartner(trainer?.partner);
		const hall = card?.region ? `Hall da Fama de ${card.region}` : 'Hall da Fama';
		const stats = trainer?.stats;
		const nicknames = window.CopaRinhaPresence?.snapshot?.nicknames;
		const nickname = nicknames?.get(userid);
		const badges = nicknames ? nickname?.badges || [] : trainer?.badges || [];
		const gold = nickname?.gold ?? (!nicknames && (trainer?.goldNickname || badges.length === 10));
		return <PSPanelWrapper room={this.props.room} fullSize={!this.editing}>
			{!this.editing && <button
				type="button" class="copa-trainer-dismiss autofocus" data-cmd="/close" aria-label="Fechar perfil"
			>×</button>}
			<article class={`copa-trainer${gold ? ' copa-trainer-gold' : ''}`}>
				{Config.copaRinhaLocalNames && (trainer && (!this.editing || ownsProfile) ? <>
					<header
						class="copa-trainer-header"
						aria-label={this.editing ? 'Prévia do cabeçalho' : undefined}
						style={copaBannerStyle(banner)}
					>
						<div class="copa-trainer-details">
							<h1 data-copa-name={gold ? undefined : userid}>{trainer.name}</h1>
							<p class={trainer.online ? 'copa-trainer-online' : ''}>{trainer.online ? 'Online' : 'Offline'}</p>
							<p>{card?.region || 'Região não definida'}</p>
							<p>{trainer.registeredAt ? `Desde ${copaDate(trainer.registeredAt)}` : 'Data de registro indisponível'}</p>
							{!this.editing && (card?.twitter || card?.discord) &&
								<CopaTrainerSocials twitter={card.twitter} discord={card.discord} />}
							<div class="copa-trainer-actions">
								{!this.editing && (ownsProfile ?
									<button type="button" class="button" onClick={this.openEditor}>Editar perfil</button> : <>
										<button
											class="button" disabled={!PS.user.named || !trainer.online} data-href={`challenge-${this.userid()}`}
										>Desafiar</button>
										<button class="button" disabled={!PS.user.named} data-href={`dm-${this.userid()}`}>Mensagem</button>
									</>)}
							</div>
						</div>
						<div
							class={`copa-profile-sprites copa-trainer-duo${partner?.scale ? ' copa-manual-duo' : ''}`}
							key={copaPairKey(avatar, partner)}
						>
							<CopaPresenceAvatar
								name={trainer.name} avatar={avatar}
								participant={toID(trainer.name)} profile
							/>
							<CopaPartnerSprite partner={partner} profile trainer={toID(trainer.name)} />
						</div>
					</header>
					<section class="copa-trainer-dream" aria-label={hall}>
						<h2>{hall}</h2>
						<ol class="copa-trainer-team">{Array.from({ length: 6 }, (_, i) => {
							const pokemon = parseCopaPartner(card?.dreamTeam[i]);
							return <li key={i} class={pokemon ? '' : 'empty'}>{pokemon ? <>
								<CopaPartnerSprite partner={pokemon} />
								<strong>{Dex.species.get(pokemon.species).name}{pokemon.shiny ? ' ✦' : ''}</strong>
							</> : <span aria-label="Espaço vazio">—</span>}</li>;
						})}</ol>
					</section>
					{this.draft && ownsProfile ? this.renderEditor(this.draft) : <>
						<nav class="copa-trainer-tabs" aria-label="Seções do perfil">
							{COPA_TRAINER_TABS.map((tab, index) => <button
								type="button" key={tab} aria-pressed={index === this.tab}
								onClick={() => {
									this.tab = index;
									if (index === 2 && this.cursor === undefined) void this.loadReplays();
									this.forceUpdate();
								}}
							>{tab}</button>)}
						</nav>
						<section class="copa-trainer-body" aria-label={COPA_TRAINER_TABS[this.tab]}>
							{this.tab === 0 && <section class="copa-trainer-badges" aria-label="Insígnias regionais">
								<h2>Insígnias <small>{badges.length}/10</small></h2>
								<div>{COPA_REGIONS.map(region => {
									const earned = badges.includes(region);
									return <button
										type="button" key={region} class={earned ? 'earned' : 'locked'}
										aria-label={`${region} · ${earned ? 'Conquistada' : 'Bloqueada'}`}
										title={region} onClick={() => {
											this.badge = this.badge === region ? undefined : region;
											this.forceUpdate();
										}}
									>
										<img src={`/assets/copa-rinha/regional-badges/${region.toLowerCase()}.png`} alt="" />
										<span>{region}</span>
									</button>;
								})}</div>
								{this.badge && <p role="status">
									{this.badge} · {badges.includes(this.badge) ? 'Conquistada' : 'Bloqueada'}
								</p>}
							</section>}
							{this.tab === 1 && (this.trainer ? <CopaCampaignHistory
								name={this.trainer.name} editable={!!ownsProfile}
								color={copaNicknameHex(this.trainer.nicknameColor) || BattleLog.usernameColor(toID(userid))}
								speciesOptions={copaProfileSpeciesOptions} spriteURL={copaPartnerSpriteURL}
							/> : <p>Legado indisponível.</p>)}
							{this.tab === 2 && <>
								<h2>Biografia</h2><p class="copa-trainer-bio">{card?.bio || 'Biografia não preenchida.'}</p>
								{[['Títulos', trainer.titles], ['Conquistas', trainer.achievements]].map(([label, entries]) =>
									typeof label === 'string' && Array.isArray(entries) && entries.length > 0 && <div key={label}>
										<h2>{label}</h2>
										<ul>{entries.map(entry => <li key={entry}>{entry}</li>)}</ul>
									</div>)}
								<h2>Batalhas contra jogadores</h2>
								{stats?.total ? <dl class="copa-trainer-stats">
									{[['Batalhas', stats.total], ['Vitórias', stats.wins], ['Derrotas', stats.losses],
										['Aproveitamento', `${Math.round(stats.wins / stats.total * 100)}%`]].map(([label, value]) =>
										<div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
								</dl> : <p>Ainda sem estatísticas registradas.</p>}
								{!!stats?.total && <p><small>Dados registrados desde a ativação dos perfis.</small></p>}
								<h2>Replays</h2>
								{this.replayError && <p role="alert">{this.replayError}</p>}
								{!this.replays.length && this.cursor === null && <p>Nenhum replay público.</p>}
								<ul class="copa-trainer-replays">{this.replays.map(replay => {
									const opponent = replay.players.find(player => player.userid !== this.userid());
									const result = !replay.winner ? 'Empate' : toID(replay.winner) === this.userid() ? 'Vitória' : 'Derrota';
									return <li key={replay.id}><div><strong>{opponent?.name}</strong>
										<small>{copaDate(replay.createdAt)} · {result}</small></div>
									<a href={`/replay.html?id=${replay.id}`} target="_blank" rel="noopener">Assistir</a></li>;
								})}</ul>
								{this.cursor !== null && <button
									class="button" disabled={this.replayLoading} onClick={() => { void this.loadReplays(); }}
								>
									{this.replayLoading ? 'Carregando…' : this.replayError ? 'Tentar novamente' : 'Carregar mais'}
								</button>}
							</>}
						</section>
					</>}
				</> : <p role="status">
					{this.error || (this.trainer === undefined ?
						'Carregando perfil…' : 'A edição está disponível para o dono da conta.')}
				</p>)}
			</article></PSPanelWrapper>;
	}
}

class CopaTrainerEditorPanel extends CopaTrainerPanel {
	static override readonly id = 'copatraineredit';
	static override readonly routes = ['copatraineredit-*'];
	static override readonly location = 'left';
	protected override readonly editing = true;
}

function copaHexToHsl(hex: string) {
	const [r, g, b] = [1, 3, 5].map(offset => parseInt(hex.slice(offset, offset + 2), 16) / 255);
	const max = Math.max(r, g, b), min = Math.min(r, g, b);
	const delta = max - min, light = (max + min) / 2;
	const hue = !delta ? 0 : max === r ? (g - b) / delta : max === g ? 2 + (b - r) / delta : 4 + (r - g) / delta;
	return {
		h: (Math.round(hue * 60) + 360) % 360,
		s: delta ? Math.round(100 * delta / (1 - Math.abs(2 * light - 1))) : 0,
		l: Math.round(light * 100),
	};
}
function copaHslToHex(h: number, s: number, l: number) {
	const light = l / 100;
	const amplitude = s / 100 * Math.min(light, 1 - light);
	return '#' + [0, 8, 4].map(offset => {
		const k = (offset + h / 30) % 12;
		const channel = light - amplitude * Math.max(-1, Math.min(k - 3, 9 - k, 1));
		return ('0' + Math.round(255 * channel).toString(16)).slice(-2);
	}).join('');
}

class CopaNicknameColorPicker extends preact.Component<{ choice: string, choose: (choice: string) => void }> {
	private hsl = copaHexToHsl(this.props.choice || '#75e5fb');

	private setHex = (value: string) => {
		this.props.choose(value);
		if (/^#[0-9a-f]{6}$/i.test(value)) this.hsl = copaHexToHsl(value);
		this.forceUpdate();
	};

	private setHsl(changes: Partial<typeof this.hsl>) {
		this.hsl = { ...this.hsl, ...changes };
		const { h, s, l } = this.hsl;
		this.props.choose(copaHslToHex(h, s, l));
		this.forceUpdate();
	}

	private chooseWheel = (ev: PointerEvent) => {
		const wheel = ev.currentTarget as HTMLElement;
		if (ev.type === 'pointerdown') wheel.setPointerCapture(ev.pointerId);
		else if (!wheel.hasPointerCapture(ev.pointerId)) return;
		const rect = wheel.getBoundingClientRect();
		const x = ev.clientX - rect.left - rect.width / 2, y = ev.clientY - rect.top - rect.height / 2;
		const h = (Math.round(Math.atan2(x, -y) * 180 / Math.PI) + 360) % 360;
		const s = Math.min(100, Math.round(Math.sqrt(x * x + y * y) * 200 / rect.width));
		this.setHsl({ h, s });
	};
	override render() {
		const { choice } = this.props;
		const color = copaNicknameHex(choice);
		const validHex = /^#[0-9a-f]{6}$/i.test(choice);
		const { h, s } = this.hsl;
		const radians = h * Math.PI / 180;
		const tip = choice && !color ?
			(validHex ? 'Aumente a luminosidade para atingir contraste de 4,5:1.' : 'Use o formato #RRGGBB.') : '';
		return <section class="copa-profile-image copa-color-picker" aria-label="Cor do nickname">
			<h3>Cor do nickname</h3>
			<div class="copa-color-wheel" onPointerDown={this.chooseWheel} onPointerMove={this.chooseWheel} aria-hidden="true">
				<span style={{ left: `${50 + s / 2 * Math.sin(radians)}%`, top: `${50 - s / 2 * Math.cos(radians)}%` }} />
			</div>
			{([['Matiz', 'h', 359], ['Saturação', 's', 100], ['Luminosidade', 'l', 100]] as const).map(([label, key, max]) =>
				<label key={key}>{label} <input
					type="range" min="0" max={max} value={this.hsl[key]} onInput={ev => {
						this.setHsl({ [key]: Number((ev.currentTarget as HTMLInputElement).value) });
					}}
				/></label>)}
			<label>HEX <input
				class="textbox" maxLength={7} value={choice} placeholder="#75E5FB" onInput={ev => {
					this.setHex((ev.currentTarget as HTMLInputElement).value.trim());
				}}
			/></label>
			<p>Prévia <strong
				class="copa-color-preview" style={{
					color: validHex ? choice : BattleLog.usernameColor(PS.user.userid),
				}}
			>{PS.user.name}</strong></p>
			{tip && <p role="status">{tip}</p>}
			<button type="button" class="button" onClick={() => this.setHex('')}>Restaurar padrão do Showdown</button>
		</section>;
	}
}

class CopaOnlinePanel extends PSRoomPanel {
	static readonly id = 'copaonline';
	static readonly routes = ['copaonline'];
	static readonly location = 'modal-popup';
	override componentDidMount() {
		super.componentDidMount();
		window.CopaRinhaPresence?.refresh();
	}
	override render() {
		const presence = window.CopaRinhaPresence;
		const snapshot = presence?.snapshot;
		return <PSPanelWrapper room={this.props.room} width={460}><div class="pad copa-online">
			<h3>Usuários online</h3>
			{!Config.copaRinhaLocalNames ? <p>Disponível no client Copa Rinha.</p> : <>
				<p class="copa-online-summary" role="status">
					{snapshot ? `${snapshot.total} conectados · ${snapshot.users.length} jogadores identificados` :
					presence?.state === 'offline' ? 'Sem conexão. A lista será atualizada ao reconectar.' :
					presence?.state === 'unavailable' ? 'Lista indisponível. Tente atualizar novamente.' : 'Atualizando usuários…'}</p>
				{snapshot && <>
					<ul class="copa-online-list">{snapshot.users.map(user => {
						const id = toID(user.name);
						return <li key={id}>
							<CopaAvatarLink name={user.name} avatar={user.avatar} />
							<div class="copa-online-player">
								<button
									class="button" data-href={`copatrainer-${id}`} data-copa-name={id}
									style={{ color: BattleLog.usernameColor(id) }}
								>{user.name}</button>
								<small>
									{user.statusType === 'idle' ? 'Ausente' : user.statusType === 'busy' ? 'Ocupado' : 'Online'}
									{user.inBattle ? ' · Em batalha' : ''}
									{id === PS.user.userid ? ' · Você' : ''}</small>
								{user.status && <p>{user.status.replace(/^!/, '')}</p>}
							</div>
							<button
								class="button" data-href={`challenge-${id}`}
								disabled={!PS.user.named || id === PS.user.userid}
							>Desafiar</button>
						</li>;
					})}</ul>
					{!snapshot.users.length && <p>Nenhum jogador identificado online.</p>}
					<p class="copa-online-guests">{snapshot.guests} visitantes anônimos</p>
					<small>Visitantes representam sessões anônimas; abas diferentes podem pertencer à mesma pessoa.</small>
				</>}
				<p class="buttonbar">
					<button class="button" onClick={() => presence?.refresh()} disabled={presence?.pending}>Atualizar</button>
					<button class="button" name="closeRoom">Fechar</button>
				</p>
			</>}
		</div></PSPanelWrapper>;
	}
}
PS.addRoomType(CopaOnlinePanel);

class CopaMembersPanel extends PSRoomPanel {
	static readonly id = 'copamembers';
	static readonly routes = ['copamembers'];
	static readonly location = 'modal-popup';
	query = '';
	override componentDidMount() {
		super.componentDidMount();
		window.CopaRinhaPresence?.refresh();
	}
	search = (ev: Event) => {
		this.query = (ev.currentTarget as HTMLInputElement).value;
		this.forceUpdate();
	};
	override render() {
		const presence = window.CopaRinhaPresence;
		const members = presence?.snapshot?.members;
		const query = toID(this.query);
		const matching = members?.filter(member => toID(member.name).includes(query));
		return <PSPanelWrapper room={this.props.room} width={460}><div class="pad copa-online copa-members">
			<h3>Membros</h3>
			{Config.copaRinhaLocalNames ? <>
				<p class="copa-online-summary" role="status">
					{members ? `${members.length} cadastrados · ${members.filter(member => member.online).length} conectados` :
					presence?.state === 'offline' ? 'Sem conexão. A lista será atualizada ao reconectar.' :
					members === null || presence?.state === 'unavailable' ? 'Lista indisponível. Tente atualizar.' :
					'Atualizando membros…'}
				</p>
				{members && <>
					<input
						class="textbox" type="search" aria-label="Buscar por nickname"
						placeholder="Buscar por nickname" value={this.query} onInput={this.search}
					/>
					{matching?.length ? <ul class="copa-online-list">{matching.map(member => {
						const id = toID(member.name);
						return <li key={id}>
							<div class="copa-member-sprites">
								{member.partner ? <button
									type="button" class="copa-avatar-link" aria-label={`Ver perfil de ${member.name}`}
									onClick={ev => {
										ev.stopPropagation();
										PS.join(`copaprofile-${id}` as RoomID, {
											args: { name: member.name, avatar: member.avatar }, parentElem: ev.currentTarget as HTMLElement,
										});
									}}
								><CopaCompactPair name={member.name} avatar={member.avatar} partner={member.partner} /></button> :
								<CopaAvatarLink name={member.name} avatar={member.avatar} />}
							</div>
							<div class="copa-online-player">
								<a
									href={`copatrainer-${id}`} data-copa-name={id} style={{ color: BattleLog.usernameColor(id) }}
								>{member.name}</a> {}
								<button
									class="button small" aria-label={`Interagir com ${member.name}`} onClick={ev => {
										ev.stopPropagation();
										PS.join(`user-${id}` as RoomID, {
											args: { username: member.name, copaMember: true }, parentElem: ev.currentTarget as HTMLElement,
										});
									}}
								>⋯</button>
								<small class={member.online ? 'copa-member-connected' : ''}>
									{member.battle ? (
										<a class="copa-member-battle" href={`/${member.battle}`}>Em batalha pública</a>
									) : member.online ? 'Online' : 'Offline'}
									{id === PS.user.userid ? ' · Você' : ''}
								</small>
								{!!member.rooms.length && <p>{member.rooms.join(' · ')}</p>}
							</div>
						</li>;
					})}</ul> : <p>{query ? 'Nenhum membro encontrado.' : 'Nenhum membro cadastrado.'}</p>}
				</>}
				<p class="buttonbar">
					<button class="button" onClick={() => presence?.refresh()} disabled={presence?.pending}>Atualizar</button>
					<button class="button" name="closeRoom">Fechar</button>
				</p>
			</> : <p>Disponível no client Copa Rinha.</p>}
		</div></PSPanelWrapper>;
	}
}
PS.addRoomType(CopaMembersPanel);

const USER_PUNISHMENTS = {
	mute: { label: 'Mute', duration: '7 minutes', scope: 'room' },
	hourmute: { label: 'Hourmute', duration: '1 hour', scope: 'room' },
	ban: { label: 'Ban', duration: '2 days', scope: 'room' },
	weekban: { label: 'Weekban', duration: '1 week', scope: 'room' },
	lock: { label: 'Lock', duration: '2 days', scope: 'global' },
	weeklock: { label: 'Weeklock', duration: '1 week', scope: 'global' },
	namelock: { label: 'Namelock', duration: '2 days', scope: 'global' },
} as const;
type UserPunishment = keyof typeof USER_PUNISHMENTS;

class UserOptionsPanel extends PSRoomPanel {
	static readonly id = 'useroptions';
	static readonly routes = ['useroptions-*'];
	static readonly location = 'popup';
	static readonly noURL = true;
	getTargets() {
		const [, targetUser, targetRoomid] = PSUtils.splitFirst(this.props.room.id, '-', 2);
		let targetRoom = (targetRoomid ? PS.rooms[targetRoomid] : null) as ChatRoom | null || null;
		if (targetRoom?.type !== 'chat') targetRoom = targetRoom?.getParent() as ChatRoom;
		if (targetRoom?.type !== 'chat') targetRoom = targetRoom?.getParent() as ChatRoom;
		if (targetRoom?.type !== 'chat') targetRoom = null;
		if (targetRoom?.pmTarget) targetRoom = null;
		return { targetUser: targetUser as ID, targetRoomid: targetRoomid as RoomID, targetRoom };
	}

	handleCommand = (ev: Event) => {
		ev.preventDefault();
		ev.stopImmediatePropagation();
		const command = (ev.currentTarget as HTMLButtonElement).getAttribute('data-cmdpreview');
		if (!command) return PS.alert(TL`Room not found`, { parentElem: ev.currentTarget as HTMLElement });
		this.send(command);
	};
	send(command: string) {
		const { targetUser, targetRoom } = this.getTargets();
		if (targetRoom) {
			targetRoom.send(command);
		} else {
			PS.join(`dm-${targetUser}` as RoomID);
			PS.rooms[`dm-${targetUser}`]!.send(command);
		}
		this.close();
	}

	openPunishment = (ev: Event) => {
		const button = ev.currentTarget as HTMLButtonElement;
		const punishment = button.value as UserPunishment;
		ev.preventDefault();
		ev.stopImmediatePropagation();
		if (!(punishment in USER_PUNISHMENTS)) return;

		const { targetUser, targetRoom } = this.getTargets();
		const action = USER_PUNISHMENTS[punishment];
		const scope = action.scope === 'room' ? ` in ${targetRoom?.title || '???'}` : '';
		PS.prompt(
			`${action.label} ${targetUser}${scope} for ${action.duration}?`,
			{ okButton: action.label, parentElem: button, label: "Reason (optional):" }
		).then(reason => {
			if (reason === null) return;
			reason = reason.trim();
			this.send(`/${punishment} ${targetUser}${reason ? `, ${reason}` : ''}`);
		});
	};

	isIgnoringUser = (userid: string) => {
		const ignoring = PS.prefs.ignore || {};
		if (ignoring[userid] === 1) return true;
		return false;
	};

	override render() {
		const room = this.props.room;
		const { targetUser, targetRoom } = this.getTargets();
		const userRoomGroup = targetRoom?.users[PS.user.userid]?.charAt(0);
		const roomGroupOrder = PS.server.getGroup(userRoomGroup).order;
		const globalGroupOrder = PS.server.getGroup(PS.user.group).order;
		const canMute = !!targetRoom && roomGroupOrder <= PS.server.getGroup('%').order;
		const canBan = !!targetRoom && roomGroupOrder <= PS.server.getGroup('@').order;
		const canLock = globalGroupOrder <= PS.server.getGroup('%').order;

		return <PSPanelWrapper room={room} width={280}><div class="pad buttonmenu">
			{!Config.copaRinhaLocalNames && <p>
				<button data-cmd={`/dm ${targetUser}, /friend add ${targetUser}`} class="button">
					{TL`[Add friend]`}
				</button>
			</p>}
			<p>
				{this.isIgnoringUser(targetUser) ? (
					<button data-cmdpreview={`/unignore ${targetUser}`} onClick={this.handleCommand} class="button">
						{TL`[Unignore]`}
					</button>
				) : (
					<button data-cmdpreview={`/ignore ${targetUser}`} onClick={this.handleCommand} class="button">
						{TL`[Ignore]`}
					</button>
				)}
			</p>
			<p>
				<button data-href={`view-help-request-report-user-${targetUser}`} class="button">
					{TL`[Report]`}
				</button>
			</p>
			{(canMute || canBan) && <fieldset class="fieldset">
				<legend>Moderate in {targetRoom?.title}</legend>
				{canMute && <p>
					<button
						class="button button-first" value="mute" onClick={this.openPunishment}
						data-cmdpreview={`/mute ${targetUser}`}
					>
						{TL`[Mute]`} <small>{TL`[7m]`}</small>
					</button>
					<button
						class="button button-last" value="hourmute" onClick={this.openPunishment}
						data-cmdpreview={`/hourmute ${targetUser}`}
					>
						{TL`[Hourmute]`} <small>{TL`[1h]`}</small>
					</button>
				</p>}
				{canBan && <p>
					<button
						class="button button-first" value="ban" onClick={this.openPunishment}
						data-cmdpreview={`/ban ${targetUser}`}
					>
						{TL`[Ban]`} <small>{TL`[2d]`}</small>
					</button>
					<button
						class="button button-last" value="weekban" onClick={this.openPunishment}
						data-cmdpreview={`/weekban ${targetUser}`}
					>
						{TL`[Weekban]`} <small>{TL`[1w]`}</small>
					</button>
				</p>}
				<p>
					<button
						data-cmdpreview={`/modlog userid=${targetUser}, room=${targetRoom?.id}`} onClick={this.handleCommand} class="button"
					>
						{TL`[Modlog]`}
					</button>
				</p>
			</fieldset>}
			{canLock && <fieldset class="fieldset">
				<legend>Global moderation</legend>
				<p>
					<button
						class="button button-first" value="lock" onClick={this.openPunishment}
						data-cmdpreview={`/lock ${targetUser}`}
					>
						{TL`[Lock]`} <small>{TL`[2d]`}</small>
					</button>
					<button
						class="button button-last" value="weeklock" onClick={this.openPunishment}
						data-cmdpreview={`/weeklock ${targetUser}`}
					>
						{TL`[Weeklock]`} <small>{TL`[1w]`}</small>
					</button>
				</p>
				<p>
					<button
						class="button" value="namelock" onClick={this.openPunishment}
						data-cmdpreview={`/namelock ${targetUser}`}
					>
						{TL`[Namelock]`} <small>{TL`[2d]`}</small>
					</button>
				</p>
				<p>
					<button
						data-cmdpreview={`/modlog userid=${targetUser}, room=global`} onClick={this.handleCommand} class="button"
					>
						{TL`[Global modlog]`}
					</button>
				</p>
			</fieldset>}
		</div></PSPanelWrapper>;
	}
}

class UserListPanel extends PSRoomPanel {
	static readonly id = 'userlist';
	static readonly routes = ['userlist'];
	static readonly location = 'modal-popup';
	static readonly noURL = true;
	override render() {
		const room = this.props.room;
		const parentRoom = room.getParent() as ChatRoom;
		if (parentRoom.type !== 'chat' && parentRoom.type !== 'battle') {
			throw new Error(`UserListPanel: ${room.id} is not a chat room`);
		}

		return <PSPanelWrapper room={room} width={280}><div class="pad">
			<ChatUserList room={parentRoom} static />
		</div></PSPanelWrapper>;
	}
}

class VolumePanel extends PSRoomPanel {
	static readonly id = 'volume';
	static readonly routes = ['volume'];
	static readonly location = 'popup';

	setVolume = (e: Event) => {
		const slider = e.currentTarget as HTMLInputElement;
		PS.prefs.set(slider.name as 'effectvolume', Number(slider.value));
		this.forceUpdate();
	};
	setMute = (e: Event) => {
		const checkbox = e.currentTarget as HTMLInputElement;
		PS.prefs.set('mute', !!checkbox.checked);
		PS.update();
	};
	override componentDidMount() {
		super.componentDidMount();
		this.subscriptions.push(PS.prefs.subscribe(() => {
			this.forceUpdate();
		}));
	}
	override render() {
		const room = this.props.room;
		return <PSPanelWrapper room={room}><div class="pad">
			<h3>{TL`Volume`}</h3>
			<p class="volume">
				<label class="optlabel">
					Effects: <span class="value">{!PS.prefs.mute && PS.prefs.effectvolume ? `${PS.prefs.effectvolume}%` : `-`}</span>
				</label>
				{PS.prefs.mute ?
					<em>{TL`(muted)`}</em> :
					<input
						type="range" min="0" max="100" step="1" name="effectvolume" value={PS.prefs.effectvolume}
						onChange={this.setVolume} onInput={this.setVolume} onKeyUp={this.setVolume}
					/>}
			</p>
			<p class="volume">
				<label class="optlabel">
					Music: <span class="value">{!PS.prefs.mute && PS.prefs.musicvolume ? `${PS.prefs.musicvolume}%` : `-`}</span>
				</label>
				{PS.prefs.mute ?
					<em>{TL`(muted)`}</em> :
					<input
						type="range" min="0" max="100" step="1" name="musicvolume" value={PS.prefs.musicvolume}
						onChange={this.setVolume} onInput={this.setVolume} onKeyUp={this.setVolume}
					/>}
			</p>
			<p class="volume">
				<label class="optlabel">
					Notifications: {}
					<span class="value">{!PS.prefs.mute && PS.prefs.notifvolume ? `${PS.prefs.notifvolume}%` : `-`}</span>
				</label>
				{PS.prefs.mute ?
					<em>{TL`(muted)`}</em> :
					<input
						type="range" min="0" max="100" step="1" name="notifvolume" value={PS.prefs.notifvolume}
						onChange={this.setVolume} onInput={this.setVolume} onKeyUp={this.setVolume}
					/>}
			</p>
			<p>
				<label class="checkbox">
					<input type="checkbox" name="mute" checked={PS.prefs.mute} onChange={this.setMute} /> Mute all
				</label>
			</p>
		</div></PSPanelWrapper>;
	}
}

class OptionsPanel extends PSRoomPanel {
	static readonly id = 'options';
	static readonly routes = ['options'];
	static readonly location = 'modal-popup';

	override componentDidMount() {
		super.componentDidMount();
		this.subscribeTo(PS.user);
		PS.mainmenu.makeQuery('userdetails', PS.user.userid).then(() => this.forceUpdate());
		this.loadAltLanguage();
	}
	loadedAltLanguage = '';
	getAltLanguage() {
		let currentLanguage = Dex.text.getLanguage();
		if (currentLanguage === 'en-afd') currentLanguage = 'en';
		const browserLanguage = Dex.text.getBrowserLanguage();
		if (browserLanguage !== currentLanguage) return browserLanguage;
		return currentLanguage === 'en' ? '' : 'en';
	}
	loadAltLanguage() {
		const altLanguage = this.getAltLanguage();
		if (altLanguage === this.loadedAltLanguage) return;
		this.loadedAltLanguage = altLanguage;
		if (altLanguage) {
			void Dex.loadTextData(altLanguage).then(() => {
				if (this.loadedAltLanguage === altLanguage) this.forceUpdate();
			});
		}
	}
	override componentDidUpdate() {
		super.componentDidUpdate();
		this.loadAltLanguage();
	}
	setTheme = (e: Event) => {
		const theme = (e.currentTarget as HTMLSelectElement).value as 'light' | 'dark' | 'system';
		PS.prefs.set('theme', theme);
		this.forceUpdate();
	};
	setLayout = (e: Event) => {
		const layout = (e.currentTarget as HTMLSelectElement).value;
		switch (layout) {
		case '':
			PS.prefs.set('onepanel', null);
			PS.rightPanel ||= PS.rooms['rooms'] || null;
			break;
		case 'onepanel':
			PS.prefs.set('onepanel', true);
			break;
		case 'vertical':
			PS.prefs.set('onepanel', 'vertical');
			break;
		}
		PS.update();
	};
	setChatroomTimestamp = (ev: Event) => {
		const timestamp = (ev.currentTarget as HTMLSelectElement).value as TimestampOptions;
		PS.prefs.set('timestamps', { ...PS.prefs.timestamps, chatrooms: timestamp || undefined });
	};
	setPMsTimestamp = (ev: Event) => {
		const timestamp = (ev.currentTarget as HTMLSelectElement).value as TimestampOptions;
		PS.prefs.set('timestamps', { ...PS.prefs.timestamps, pms: timestamp || undefined });
	};
	setDefaultClient = (ev: Event) => {
		const client = (ev.currentTarget as HTMLSelectElement).value;
		PS.router.setDefaultClientCookie(client as 'old' | 'new');
		this.forceUpdate();
	};

	handleOnChange = (ev: Event) => {
		let elem = ev.currentTarget as HTMLInputElement;
		let setting = elem.name;
		let value = elem.checked;
		switch (setting) {
		case 'blockPMs': {
			PS.prefs.set('serversettings', { ...PS.prefs.serversettings, blockPMs: value });
			PS.send(value ? '/blockpms' : '/unblockpms');
			break;
		}
		case 'blockChallenges': {
			PS.prefs.set('serversettings', { ...PS.prefs.serversettings, blockChallenges: value });
			PS.send(value ? '/blockchallenges' : '/unblockchallenges');
			break;
		}
		case 'bwgfx': {
			PS.prefs.set('bwgfx', value);
			Dex.loadSpriteData(value || PS.prefs.noanim ? 'bw' : 'xy');
			break;
		}
		case 'language': {
			PS.prefs.set('serversettings', { ...PS.prefs.serversettings, language: elem.value || undefined });
			void Dex.loadTextData().then(() => PS.updateTranslatedText());
			PS.send(`/language ${Dex.text.findLanguage(Dex.text.getLanguage())?.legacyId || 'english'}`);
			break;
		}
		case 'tournaments': {
			PS.prefs.set(setting, elem.value as 'hide' | 'notify' | 'nonotify');
			break;
		}
		case 'refreshprompt':
		case 'noanim':
		case 'nopastgens':
		case 'noselfhighlight':
		case 'leavePopupRoom':
		case 'inchatpm':
			PS.prefs.set(setting, value);
			break;
		}
	};

	openCopaProfile = (ev: Event) => {
		ev.preventDefault();
		ev.stopPropagation();
		if (!PS.user.named) return;
		this.close();
		PS.join(`copatrainer-${PS.user.userid}` as RoomID);
	};

	override render() {
		const room = this.props.room;
		const serverSettings = PS.prefs.serversettings;
		const altLanguage = this.getAltLanguage();
		const currentLanguageLabel = TL`Language`;
		const altLanguageLabel = altLanguage ? TL.inLanguage('Language', altLanguage) : '';
		const languageLabel = altLanguageLabel ? `${currentLanguageLabel} (${altLanguageLabel})` : currentLanguageLabel;
		const singlePanel = TL`Single panel`;
		const verticalTabs = TL`Vertical tabs`;
		const automaticLanguage = Dex.text.findLanguage(Dex.text.getBrowserLanguage())?.name;
		const defaultClient = /(?:^|;\s*)preactalpha=1(?:;|$)/.test(document.cookie) ? 'new' : 'old';
		return <PSPanelWrapper room={room} width={380}><div class="pad">
			<p style="padding-left:50px">
				{Config.copaRinhaLocalNames ? (
					<span class="copa-settings-avatar">
						<CopaAvatarLink name={PS.user.name.trim()} avatar={String(PS.user.avatar)} />
					</span>
				) : <img
					class="trainersprite yours" width="40" height="40" style={{ float: 'left', marginLeft: '-50px' }}
					src={Dex.resolveAvatar(`${PS.user.avatar}`, PS.user.name)}
					data-href={Config.copaRinhaLocalNames ? undefined : 'avatars'}
				/>} {}
				<strong>{Config.copaRinhaLocalNames && PS.user.named ? (
					<a
						href={`copatrainer-${PS.user.userid}`} onClick={this.openCopaProfile} data-copa-name={PS.user.userid}
					>{PS.user.name}</a>
				) : PS.user.name}</strong>
				{Config.copaRinhaLocalNames && <small style="display:block">Conta Copa Rinha · autenticação local</small>}
				<StatusEditor />
			</p>

			<p style="clear:both">
				{Config.copaRinhaLocalNames ?
					PS.user.named && <button type="button" class="button" onClick={this.openCopaProfile}>Meu perfil</button> :
					<button class="button" data-href="avatars">{TL`[Avatar...]`}</button>}
			</p>

			{PS.user.named && !Config.copaRinhaLocalNames && (PS.user.registered?.userid === PS.user.userid ?
				<button className="button" data-href="changepassword">{TL`[Password...]`}</button> :
				<button className="button" data-href="register">{TL`[Register]`}</button>)}

			<hr />
			<h3>{TL`General`}</h3>
			<p>
				<label class="optlabel">
					<i class="fa fa-globe" aria-hidden></i> {TL.label(languageLabel)}
					<select
						name="language" onChange={this.handleOnChange} class="select"
						value={PS.prefs.serversettings.language || ''}
					>
						<option value="">{TL`Automatic (${automaticLanguage})`}</option>
						{Dex.text.languages().map(lang => <option value={lang.legacyId}>{lang.fullName}</option>)}
					</select>
				</label>
			</p>
			<hr />
			{!Config.copaRinhaLocalNames && <>
				<div class="construction">
					<p>
						This is the new client.
					</p>
					<label class="label" style="width:auto">{TL.label(TL`Default`)}<select
						name="defaultclient" class="select" onChange={this.setDefaultClient} value={defaultClient}
					>
						<option value="old">Old client</option>
						<option value="new">New client</option>
					</select></label>
					<p>
						<a class="button" href="/oldclient" style="font-weight: normal">
							{defaultClient === 'old' ? "Back to old client" : "Use old client temporarily"}
						</a>
					</p>
				</div>
			</>}
			<hr />
			<h3>{TL`Appearance`}</h3>
			<p>
				<label class="optlabel">{TL.label(TL`Theme`)}<select
					name="theme" class="select" onChange={this.setTheme} value={PS.prefs.theme || 'light'}
				>
					<option value="light">{TL`Light`}</option>
					<option value="dark">{TL`Dark`}</option>
					<option value="system">{TL`Match system theme`}</option>
				</select></label>
			</p>
			<p>
				<label class="optlabel">{TL.label(TL`Layout`)}<select
					name="layout" class="select" onChange={this.setLayout}
					value={PS.prefs.onepanel === true ? 'onepanel' : PS.prefs.onepanel || ''}
				>
					<option value="">
						{window.innerWidth < 700 || window.innerHeight < 430 ? TL`Automatic (${verticalTabs})` :
						window.innerWidth < 900 ? TL`Automatic (${singlePanel})` :
						TL`Two panels (if wide enough)`}
					</option>
					<option value="onepanel">{singlePanel}</option>
					<option value="vertical">{verticalTabs}</option>
				</select></label>
			</p>
			<p>
				<label class="optlabel">
					{TL.label(TL`Background`)}<button class="button" data-href="changebackground">
						{Config.copaRinhaLocalNames ? 'Papel de parede da página inicial' : TL`[Change background]`}
					</button>
				</label>
			</p>
			{Config.copaRinhaLocalNames && <p>
				<a href="/copa-creditos.html" target="_blank" rel="noopener">Créditos e licenças</a>
			</p>}
			<p>
				<label class="checkbox"> <input
					name="noanim" checked={PS.prefs.noanim || false} type="checkbox" onChange={this.handleOnChange}
				/> {TL`Disable animations`}</label>
			</p>
			<p>
				<label class="checkbox"><input
					name="bwgfx" checked={PS.prefs.bwgfx || false} type="checkbox" onChange={this.handleOnChange}
				/>  {TL`Use 2D sprites instead of 3D models`}</label>
			</p>
			<p>
				<label class="checkbox"><input
					name="nopastgens" checked={PS.prefs.nopastgens || false} type="checkbox" onChange={this.handleOnChange}
				/> {TL`Use modern sprites for past generations`}</label>
			</p>
			<hr />
			<h3>{TL`Chat`}</h3>
			<p>
				<label class="checkbox"><input
					name="blockPMs" checked={!!serverSettings.blockPMs} type="checkbox" onChange={this.handleOnChange}
				/> {TL`Block DMs`}</label>
			</p>
			<p>
				<label class="checkbox"><input
					name="blockChallenges" checked={!!serverSettings.blockChallenges} type="checkbox" onChange={this.handleOnChange}
				/> {TL`Block challenges`}</label>
			</p>
			<p>
				<label class="checkbox"><input
					name="inchatpm" checked={PS.prefs.inchatpm || false} type="checkbox" onChange={this.handleOnChange}
				/> {TL`Show DMs in chatrooms`}</label>
			</p>
			<p>
				<label class="checkbox"><input
					name="noselfhighlight" checked={PS.prefs.noselfhighlight || false} type="checkbox" onChange={this.handleOnChange}
				/> {TL`Do not highlight when your name is said in chat`}</label>
			</p>
			<p>
				<label class="checkbox"><input
					name="leavePopupRoom" checked={PS.prefs.leavePopupRoom || false} type="checkbox" onChange={this.handleOnChange}
				/> {TL`Confirm before leaving a room`}</label>
			</p>
			<p>
				<label class="checkbox"><input
					name="refreshprompt" checked={PS.prefs.refreshprompt || false} type="checkbox" onChange={this.handleOnChange}
				/> {TL`Confirm before refreshing`}</label>
			</p>
			<p>
				<label class="optlabel">
					{TL.label(TL`Tournaments`)}<select
						name="tournaments" class="select" onChange={this.handleOnChange} value={PS.prefs.tournaments || 'notify'}
					>
						<option value="notify">{TL`Always notify`}</option>
						<option value="nonotify">{TL`Notify when joined`}</option>
						<option value="hide">{TL`Hide`}</option>
					</select>
				</label>
			</p>
			<p>
				<label class="optlabel">{TL.label(TL`Timestamps`)}<select
					name="layout" class="select" onChange={this.setChatroomTimestamp} value={PS.prefs.timestamps.chatrooms || ''}
				>
					<option value="">{TL`Off`}</option>
					<option value="minutes">[HH:MM]</option>
					<option value="seconds">[HH:MM:SS]</option>
				</select></label>
			</p>
			<p>
				<label class="optlabel">{TL.label(TL`Timestamps in DMs`)}<select
					name="layout" class="select" onChange={this.setPMsTimestamp} value={PS.prefs.timestamps.pms || ''}
				>
					<option value="">{TL`Off`}</option>
					<option value="minutes">[HH:MM]</option>
					<option value="seconds">[HH:MM:SS]</option>
				</select></label>
			</p>
			<p>
				<label class="optlabel">
					{TL.label(TL`Chat preferences`)}
					<button class="button" data-href="chatformatting">{TL`[Text formatting...]`}</button>
				</label>
			</p>
			<hr />
			{PS.user.named ? <p class="buttonbar" style="text-align: right">
				<button class="button" data-href="login"><i class="fa fa-pencil" aria-hidden></i> {TL`[Change name]`}</button> {}
				<button class="button" data-cmd="/logout"><i class="fa fa-power-off" aria-hidden></i> {TL`[Log out]`}</button>
			</p> : <p class="buttonbar" style="text-align: right">
				<button class="button" data-href="login"><i class="fa fa-pencil" aria-hidden></i> {TL`[Choose name]`}</button>
			</p> }
		</div></PSPanelWrapper>;
	}
}

class GooglePasswordBox extends preact.Component<{ name: string }> {
	override componentDidMount() {
		window.gapiCallback = (response: any) => {
			PS.user.changeNameWithPassword(this.props.name, response.credential, { needsGoogle: true });
		};

		PS.user.gapiLoaded = true;
		const script = document.createElement('script');
		script.async = true;
		script.src = 'https://accounts.google.com/gsi/client';
		document.getElementsByTagName('head')[0].appendChild(script);
	}
	override render() {
		return <div class="google-password-box">
			<div
				id="g_id_onload" data-client_id="912270888098-jjnre816lsuhc5clj3vbcn4o2q7p4qvk.apps.googleusercontent.com"
				data-context="signin" data-ux_mode="popup" data-callback="gapiCallback" data-auto_prompt="false"
			></div>
			<div
				class="g_id_signin" data-type="standard" data-shape="pill" data-theme="filled_blue" data-text="continue_with"
				data-size="large" data-logo_alignment="left" data-auto_select="true" data-itp_support="true"
				style="width:fit-content;margin:0 auto"
			>{TL`Loading Google log-in button...`}</div>
		</div>;
	}
}

class LoginPanel extends PSRoomPanel {
	static readonly id = 'login';
	static readonly routes = ['login'];
	static readonly location = 'modal-popup';
	declare state: { passwordShown?: boolean };
	private copaName: string | null = null;

	override componentDidMount() {
		super.componentDidMount();
		this.subscriptions.push(PS.user.subscribe(args => {
			if (args) {
				if (args.success) {
					this.close();
					return;
				}
				this.props.room.args = args;
				setTimeout(() => this.focus(), 1);
			}
			this.forceUpdate();
		}));
	}
	getUsername() {
		if (Config.copaRinhaLocalNames) {
			return this.copaName ?? PS.user.loggingIn ?? (this.props.room.args?.name as string | undefined) ??
				(PS.user.named ? PS.user.name : '');
		}
		const loginName = PS.user.loggingIn || this.props.room.args?.name as string;
		if (loginName) return loginName;

		const input = this.base?.querySelector<HTMLInputElement>('input[name=username]');
		if (input && !input.disabled) {
			return input.value;
		}
		return PS.user.named ? PS.user.name : '';
	}
	handleSubmit = (ev: Event) => {
		ev.preventDefault();
		if (Config.copaRinhaLocalNames && window.CopaAccounts) {
			const password = this.base!.querySelector<HTMLInputElement>('input[name=copapassword]')!;
			void window.CopaAccounts.authenticate('login', this.getUsername(), password.value);
			password.value = '';
			return;
		}

		const passwordBox = this.base!.querySelector<HTMLInputElement>('input[name=password]');
		if (passwordBox) {
			PS.user.changeNameWithPassword(this.getUsername(), passwordBox.value);
		} else {
			PS.user.changeName(this.getUsername());
		}
	};
	update = () => {
		if (Config.copaRinhaLocalNames) {
			this.copaName = this.base!.querySelector<HTMLInputElement>('input[name=username]')!.value;
			this.props.room.args = null;
		}
		this.forceUpdate();
	};
	override focus(_options?: PSRoomFocusOptions) {
		const passwordBox = this.base!.querySelector<HTMLInputElement>('input[name=password]');
		const usernameBox = this.base!.querySelector<HTMLInputElement>('input[name=username]');
		(passwordBox || usernameBox)?.select();
	}
	reset = (ev: Event) => {
		ev.preventDefault();
		ev.stopImmediatePropagation();
		this.props.room.args = null;
		this.forceUpdate();
	};
	handleShowPassword = (ev: Event) => {
		ev.preventDefault();
		ev.stopImmediatePropagation();
		this.setState({ passwordShown: !this.state.passwordShown });
	};
	override render() {
		const room = this.props.room;
		const loginState = room.args as PSLoginState;
		if (Config.copaRinhaLocalNames) {
			return <PSPanelWrapper room={room} width={320}><div class="pad">
				<h3>Conta Copa Rinha</h3>
				<p>Conta exclusiva da Copa Rinha. Não reutilize sua senha do Pokémon Showdown ou de outros sites.</p>
				<form onSubmit={this.handleSubmit}>
					{loginState?.error && <p class="error">{loginState.error}</p>}
					<p><label class="label">
						<span>Nickname</span>
						<input
							class="textbox" type="text" name="username" maxLength={18} autocomplete="off"
							onInput={this.update} onChange={this.update} value={this.getUsername()} disabled={!!PS.user.loggingIn}
						/>
					</label></p>
					{window.CopaAccounts && <p><a href="/copa-conta.html" target="_blank" rel="noopener noreferrer">
						Recuperação administrativa de conta
					</a></p>}
					{window.CopaAccounts && <p><label class="label">Senha Copa Rinha {}
						<input
							class="textbox" type="password" name="copapassword" autocomplete="current-password"
							minLength={10} maxLength={128} required
						/>
					</label></p>}
					<p class="buttonbar">
						{window.CopaAccounts && <button
							type="button" class="button" disabled={!!PS.user.loggingIn} onClick={() => {
								const input = this.base!.querySelector<HTMLInputElement>('input[name=copapassword]')!;
								void window.CopaAccounts!.authenticate('register', this.getUsername(), input.value); input.value = '';
							}}
						>Registrar conta</button>}
						<button type="submit" class="button" disabled={!!PS.user.loggingIn}>
							{PS.user.loggingIn ? 'Entrando...' : 'Entrar'}
						</button> {}
						<button type="button" name="closeRoom" class="button">Cancelar</button>
					</p>
				</form>
			</div></PSPanelWrapper>;
		}
		return <PSPanelWrapper room={room} width={280}><div class="pad">
			<h3>{TL`[Log in]`}</h3>
			<form onSubmit={this.handleSubmit}>
				{loginState?.error && <p class="error">{loginState.error}</p>}
				<p><label class="label">
					{TL.label(TL`Username`)}
					<small class="preview" style={`color:${BattleLog.usernameColor(toID(this.getUsername()))}`}>{TL`(color)`}</small>
					<input
						class="textbox" type="text" name="username"
						onInput={this.update} onChange={this.update} autocomplete="username"
						value={this.getUsername()} disabled={!!PS.user.loggingIn || !!loginState?.name}
					/>
				</label></p>
				{PS.user.named && !loginState && <p>
					<small>{TL`(Others will be able to see your name change. To change name privately, use "Log out")`}</small>
				</p>}
				{loginState?.needsPassword && <p>
					<i class="fa fa-level-up fa-rotate-90" aria-hidden></i> <strong>{TL`if you registered this name:`}</strong>
					<label class="label">
						{TL.label(TL`Password`)}
						<input
							class="textbox" type={this.state.passwordShown ? 'text' : 'password'} name="password"
							autocomplete="current-password" style="width:173px"
						/>
						<button
							type="button" onClick={this.handleShowPassword} aria-label={TL`[Show password]`}
							class="button" style="float:right;margin:-21px 0 10px;padding: 2px 6px"
						><i class="fa fa-eye" aria-hidden></i></button>
					</label>
				</p>}
				{loginState?.needsGoogle && <>
					<p><i class="fa fa-level-up fa-rotate-90" aria-hidden></i> <strong>{TL`if you registered this name:`}</strong></p>
					<p><GooglePasswordBox name={this.getUsername()} /></p>
				</>}
				<p class="buttonbar">
					{PS.user.loggingIn ? (
						<button disabled class="cur">{TL`Logging in...`}</button>
					) : loginState?.needsPassword ? (
						<>
							<button type="submit" class="button"><strong>{TL`[Log in]`}</strong></button> {}
							<button type="button" onClick={this.reset} class="button">{TL`[Cancel]`}</button>
						</>
					) : loginState?.needsGoogle ? (
						<button type="button" onClick={this.reset} class="button">{TL`[Cancel]`}</button>
					) : (
						<>
							<button type="submit" class="button"><strong>{TL`[Choose name]`}</strong></button> {}
							<button type="button" name="closeRoom" class="button">{TL`[Cancel]`}</button>
						</>
					)} {}
				</p>
				{loginState?.name && <div>
					<p>
						<i class="fa fa-level-up fa-rotate-90" aria-hidden></i> <strong>{TL`if not:`}</strong>
					</p>
					<p style={{ maxWidth: '210px', margin: '0 auto' }}>
						{TL`This is someone else's account. Sorry.`}
					</p>
					<p class="buttonbar">
						<button class="button" onClick={this.reset}>{TL`[Try another name]`}</button>
					</p>
				</div>}
			</form>
		</div></PSPanelWrapper>;
	}
}

class AvatarsPanel extends PSRoomPanel {
	static readonly id = 'avatars';
	static readonly routes = ['avatars'];
	static readonly location = 'modal-popup';

	override render() {
		const room = this.props.room;

		const avatars: [number, string][] = [];
		for (let i = 1; i <= 293; i++) {
			if (i === 162 || i === 168) continue;
			avatars.push([i, window.BattleAvatarNumbers?.[i] || `${i}`]);
		}

		return <PSPanelWrapper room={room} width={1210}><div class="pad">
			{Config.copaRinhaLocalNames && <p>
				Os avatares da Copa são associações visuais administradas, sem comprovação de identidade.
				Os avatares padrão continuam disponíveis.
			</p>}
			<label class="optlabel"><strong>Choose an avatar or </strong>
				<button class="button" data-cmd="/close"> {TL`[Cancel]`}</button>
			</label>
			<div class="avatarlist">
				{avatars.map(([i, avatar]) => (
					<button
						data-cmd={`/closeand /avatar ${avatar}`} title={`/avatar ${avatar}`}
						class={`option pixelated${avatar === PS.user.avatar ? ' cur' : ''}`}
						style={`background-position: -${((i - 1) % 16) * 80 + 1}px -${Math.floor((i - 1) / 16) * 80 + 1}px`}
					></button>
				))}
			</div>
			<div style="clear:left"></div>
			<p><button class="button" data-cmd="/close">{TL`[Cancel]`}</button></p>
		</div></PSPanelWrapper>;
	}
}

class BattleForfeitPanel extends PSRoomPanel {
	static readonly id = 'forfeit';
	static readonly routes = ['forfeitbattle'];
	static readonly location = 'modal-popup';
	static readonly noURL = true;

	override render() {
		const room = this.props.room;
		const battleRoom = room.getParent() as BattleRoom;

		return <PSPanelWrapper room={room} width={480}><div class="pad">
			<p>{TL`Forfeiting makes you lose the battle. Are you sure?`}</p>
			<p>
				<button data-cmd="/closeand /inopener /closeand /forfeit" class="button">
					<strong>{TL`[Forfeit and close]`}</strong>
				</button> {}
				<button data-cmd="/closeand /inopener /forfeit" class="button">{TL`[Forfeit]`}</button> {}
				{battleRoom.battle && !battleRoom.battle.rated && <button type="button" data-href="replaceplayer" class="button">
					{TL`[Replace player]`}
				</button>} {}
				<button type="button" data-cmd="/close" class="button">
					{TL`[Cancel]`}
				</button>
			</p>
		</div></PSPanelWrapper>;
	}
}

class ReplacePlayerPanel extends PSRoomPanel {
	static readonly id = 'replaceplayer';
	static readonly routes = ['replaceplayer'];
	static readonly location = 'modal-popup';
	static readonly noURL = true;

	handleReplacePlayer = (ev: Event) => {
		const room = this.props.room;
		const battleRoom = room.getParent()?.getParent() as BattleRoom;
		const newPlayer = this.base?.querySelector<HTMLInputElement>("input[name=newplayer]")?.value;
		if (!newPlayer?.length) return battleRoom.errorReply(TL`Enter player's name`);
		if (battleRoom.battle.ended) return battleRoom.errorReply(TL`Cannot replace player, battle has already ended.`);
		const playerSlot = battleRoom.battle.mySide.sideid;
		battleRoom.send('/leavebattle');
		battleRoom.send(`/addplayer ${newPlayer}, ${playerSlot}`);
		this.close();
		ev.preventDefault();
	};

	override render() {
		const room = this.props.room;

		return <PSPanelWrapper room={room} width={480}><div class="pad">
			<form onSubmit={this.handleReplacePlayer}>
				<p>{TL`Replacement player's name:`}</p>
				<p>
					<input name="newplayer" class="textbox autofocus" />
				</p>
				<p class="buttonbar">
					<button type="submit" class="button">
						<strong>{TL`[Replace]`}</strong>
					</button> {}
					<button type="button" data-cmd="/close" class="button">
						{TL`[Cancel]`}
					</button>
				</p>
			</form>
		</div></PSPanelWrapper>;
	}
}

class ChangePasswordPanel extends PSRoomPanel {
	static readonly id = "changepassword";
	static readonly routes = ["changepassword"];
	static readonly location = "modal-popup";
	static readonly noURL = true;

	declare state: { errorMsg: string };

	handleChangePassword = (ev: Event) => {
		ev.preventDefault();
		let oldpassword = this.base?.querySelector<HTMLInputElement>('input[name=oldpassword]')?.value;
		let password = this.base?.querySelector<HTMLInputElement>('input[name=password]')?.value;
		let cpassword = this.base?.querySelector<HTMLInputElement>('input[name=cpassword]')?.value;
		if (!oldpassword?.length ||
			!password?.length ||
			!cpassword?.length) return this.setState({ errorMsg: TL`All fields are required` });
		if (password !== cpassword) return this.setState({ errorMsg: TL`Passwords do not match` });
		PSLoginServer.query("changepassword", {
			oldpassword,
			password,
			cpassword,
		}).then(data => {
			if (data?.actionerror) return this.setState({ errorMsg: data?.actionerror });
			PS.alert(TL`Your password was successfully changed!`);

		}).catch(err => {
			console.error(err);
			this.setState({ errorMsg: err.message });
		});

		this.setState({ errorMsg: '' });
	};

	override render() {
		const room = this.props.room;
		if (Config.copaRinhaLocalNames) {
			return <PSPanelWrapper room={room} width={320}><div class="pad">
				<h3>Identificação da Copa Rinha</h3>
				<p>Use sua conta exclusiva da Copa Rinha. Nunca informe aqui sua senha do Showdown.</p>
				<button class="button" data-href="login">Escolher nome</button>
			</div></PSPanelWrapper>;
		}

		return <PSPanelWrapper room={room} width={280}><div class="pad">
			<form onSubmit={this.handleChangePassword}>
				{ !!this.state.errorMsg?.length && <p>
					<b class="message-error"> {this.state.errorMsg}</b>
				</p> }
				<p>{TL`Change your password:`}</p>
				<p>
					<label class="label">
						{TL.label(TL`Username`)}
						<input name="username" value={PS.user.name} readOnly={true} autocomplete="username" class="textbox disabled" />
					</label>
				</p>
				<p>
					<label class="label">
						{TL.label(TL`Old password`)}
						<input name="oldpassword" type="password" autocomplete="current-password" class="textbox autofocus" />
					</label>
				</p>
				<p>
					<label class="label">
						{TL.label(TL`New password`)}
						<input name="password" type="password" autocomplete="new-password" class="textbox" />
					</label>
				</p>
				<p>
					<label class="label">
						{TL.label(TL`New password (confirm)`)}
						<input name="cpassword" type="password" autocomplete="new-password" class="textbox" />
					</label>
				</p>
				<p class="buttonbar">
					<button type="submit" class="button">
						<strong>{TL`[Change password]`}</strong>
					</button> {}
					<button type="button" data-cmd="/close" class="button">{TL`[Cancel]`}</button>
				</p>
			</form>
		</div>
		</PSPanelWrapper>;
	}
}

class RegisterPanel extends PSRoomPanel {
	static readonly id = "register";
	static readonly routes = ["register"];
	static readonly location = "modal-popup";
	static readonly noURL = true;
	static readonly rightPopup = true;

	declare state: { errorMsg: string };

	handleRegisterUser = (ev: Event) => {
		ev.preventDefault();
		let captcha = this.base?.querySelector<HTMLInputElement>('input[name=captcha]')?.value;
		let password = this.base?.querySelector<HTMLInputElement>('input[name=password]')?.value;
		let cpassword = this.base?.querySelector<HTMLInputElement>('input[name=cpassword]')?.value;
		if (!captcha?.length || !password?.length || !cpassword?.length) {
			return this.setState({ errorMsg: TL`All fields are required` });
		}
		if (password !== cpassword) return this.setState({ errorMsg: TL`Passwords do not match` });

		if (typeof BattleText !== 'undefined') {
			for (const lang in BattleText) {
				const pikachuName = BattleText[lang].Pokedex?.['pikachu']?.name;
				if (captcha.trim().toLowerCase() === pikachuName?.toLowerCase()) {
					captcha = 'pikachu';
					break;
				}
			}
		}

		PSLoginServer.query("register", {
			captcha,
			password,
			cpassword,
			username: PS.user.name,
			challstr: PS.user.challstr,
		}).then(data => {
			if (data?.actionerror) this.setState({ errorMsg: data?.actionerror });
			if (data?.curuser?.loggedin) {
				let name = data.curuser.username;
				PS.user.registered = { name, userid: toID(name) };
				if (data?.assertion) PS.user.handleAssertion(name, data?.assertion);
				this.close();
				PS.alert(TL`You have been successfully registered.`);
			}
		}).catch(err => {
			console.error(err);
			this.setState({ errorMsg: err.message });
		});

		this.setState({ errorMsg: '' });
	};

	override render() {
		const room = this.props.room;
		if (Config.copaRinhaLocalNames) {
			return <PSPanelWrapper room={room} width={320}><div class="pad">
				<h3>Identificação da Copa Rinha</h3>
				<p>Use sua conta exclusiva da Copa Rinha. Nunca informe aqui sua senha do Showdown.</p>
				<button class="button" data-href="login">Escolher nome</button>
			</div></PSPanelWrapper>;
		}

		return <PSPanelWrapper room={room} width={280}><div class="pad">
			<form onSubmit={this.handleRegisterUser}>
				{ !!this.state.errorMsg?.length && <p>
					<b class="message-error"> {this.state.errorMsg}</b>
				</p> }
				<p>{TL`Register your account:`}</p>
				<p>
					<label class="label">
						{TL.label(TL`Username`)}
						<input name="name" value={PS.user.name} readOnly={true} autocomplete="username" class="textbox disabled" />
					</label>
				</p>
				<p>
					<label class="label">
						{TL.label(TL`Password`)}
						<input name="password" type="password" autocomplete="new-password" class="textbox autofocus" />
					</label>
				</p>
				<p>
					<label class="label">
						{TL.label(TL`Password (confirm)`)}
						<input name="cpassword" type="password" autocomplete="new-password" class="textbox" />
					</label>
				</p>
				<p>
					<label class="label"><img
						src="https://play.pokemonshowdown.com/sprites/gen5ani/pikachu.gif"
						alt={TL`An Electric-type mouse that is the mascot of the Pokémon franchise.`}
					/></label>
				</p>
				<p>
					<label class="label">
						{TL`What is this Pokémon?`} {}
						<input name="captcha" class="textbox" />
					</label>
				</p>
				<p class="buttonbar">
					<button type="submit" class="button"><strong>{TL`[Register]`}</strong></button> {}
					<button type="button" data-cmd="/close" class="button">{TL`[Cancel]`}</button>
				</p>
			</form>

		</div>
		</PSPanelWrapper>;
	}
}

class BackgroundListPanel extends PSRoomPanel {
	static readonly id = 'changebackground';
	static readonly routes = ['changebackground'];
	static readonly location = 'modal-popup';
	static readonly noURL = true;
	static handleDrop(ev: DragEvent) {
		const files = ev.dataTransfer?.files;
		if (files?.[0]?.type?.startsWith('image/')) {
			// It's an image file, try to set it as a background
			BackgroundListPanel.handleUploadedFiles(files);
			return true;
		}
	}

	declare state: { status?: string, bgUrl?: string };

	setBg = (ev: Event) => {
		let curtarget = ev.currentTarget as HTMLButtonElement;
		let bg = curtarget.value;
		if (bg === 'custom') {
			PSBackground.set(this.props.room.args?.bgUrl as string || '', 'custom');
			this.close();
		} else {
			PSBackground.set('', bg);
		}
		ev.preventDefault();
		ev.stopImmediatePropagation();
		this.forceUpdate();
	};

	static handleUploadedFiles(files: FileList | null | undefined, skipConfirm?: boolean) {
		if (!files?.[0]) return;

		const file = files[0];
		const reader = new FileReader();

		reader.onload = () => {
			const bgUrl = reader.result as string;
			if (bgUrl.length > 4200000) {
				PS.join('changebackground' as RoomID, {
					args: { error: `Image is too large and can't be saved. It should be under 3.5MB or so.` },
				});
				return;
			}
			if (skipConfirm) {
				PSBackground.set(bgUrl, 'custom');
			} else {
				PS.join('changebackground' as RoomID, {
					args: { bgUrl },
				});
			}
			PS.rooms['changebackground']?.update(null);
		};

		reader.onerror = () => {
			PS.join('changebackground' as RoomID, {
				args: { error: "Failed to load background image." },
			});
		};
		reader.readAsDataURL(file);
	}

	uploadBg = (ev: Event) => {
		this.setState({ status: undefined });
		const input = this.base?.querySelector<HTMLInputElement>('input[name=bgfile]');
		BackgroundListPanel.handleUploadedFiles(input?.files, true);
		ev.preventDefault();
		ev.stopImmediatePropagation();
	};

	renderUpload() {
		const room = this.props.room;
		if (room.args?.error) {
			return <PSPanelWrapper room={room} width={480}><div class="pad">
				<p class="error">{room.args.error}</p>
				<p class="buttonbar">
					<button data-cmd="/close" class="button"><strong>{TL`[Done]`}</strong></button>
				</p>
			</div></PSPanelWrapper>;
		}

		if (room.args?.bgUrl) {
			return <PSPanelWrapper room={room} width={480}><div class="pad">
				<p>
					<img src={room.args.bgUrl as string} style="display:block;margin:auto;max-width:90%;max-height:500px" />
				</p>
				<p class="buttonbar">
					<button onClick={this.setBg} value="custom" class="button"><strong>{TL`[Set as background]`}</strong></button> {}
					<button data-cmd="/close" class="button">{TL`[Cancel]`}</button>
				</p>
			</div></PSPanelWrapper>;
		}

		return null;
	}

	override render() {
		const room = this.props.room;
		const option = (val: string) => val === PSBackground.id ? 'option cur' : 'option';
		return this.renderUpload() || <PSPanelWrapper room={room} width={480}><div class="pad">
			{Config.copaRinhaLocalNames && <>
				<p><strong>Papel de parede da página inicial</strong></p>
				<p>A imagem fica somente no início e é salva neste navegador. As outras páginas mantêm o fundo escuro.</p>
				<p>
					<button onClick={this.setBg} value="copa-default" class="button">Restaurar fundo padrão</button> {}
					<button onClick={this.setBg} value="copa-matte-blue" class="button">Azul fosco</button>
				</p>
				<p><a href="/copa-creditos.html" target="_blank" rel="noopener">Créditos e licenças</a></p>
			</>}
			<p><strong>{TL`Default`}</strong></p>
			<div class="bglist">
				<button onClick={this.setBg} value="" class={option('')}>
					<strong
						style="
						background: #888888;
						color: white;
						padding: 16px 18px;
						display: block;
						font-size: 12pt;
					"
					>{TL`[Random]`}</strong>
				</button>
			</div>
			<div style="clear: left"></div>
			<p><strong>{TL`Official`}</strong></p>
			<div class="bglist">
				<button onClick={this.setBg} value="charizards" class={option('charizards')}>
					<span class="bg" style="background-position: 0 -0px"></span>{}
					Charizards
				</button>
				<button onClick={this.setBg} value="horizon" class={option('horizon')}>
					<span class="bg" style="background-position: 0 -90px"></span>{}
					Horizon
				</button>
				<button onClick={this.setBg} value="ocean" class={option('ocean')}>
					<span class="bg" style="background-position: 0 -270px"></span>{}
					Ocean
				</button>
				<button onClick={this.setBg} value="shaymin" class={option('shaymin')}>
					<span class="bg" style="background-position: 0 -360px"></span>{}
					Shaymin
				</button>
				<button onClick={this.setBg} value="solidblue" class={option('solidblue')}>
					<span class="bg" style="background: #344b6c"></span>{}
					Solid blue
				</button>
			</div>
			<div style="clear: left"></div>
			<p><strong>{TL`Custom`}</strong></p>
			<p>
				Upload:
			</p>
			<p><input type="file" accept="image/*" name="bgfile" onChange={this.uploadBg} /></p>
			{!!this.state.status && <p class="error">{this.state.status}</p>}
			<p class="buttonbar">
				<button data-cmd="/close" class="button"><strong>{TL`[Done]`}</strong></button>
			</p>
		</div>
		</PSPanelWrapper>;
	}
}

class ChatFormattingPanel extends PSRoomPanel {
	static readonly id = 'chatformatting';
	static readonly routes = ['chatformatting'];
	static readonly location = 'modal-popup';
	static readonly noURL = true;

	handleOnChange = (ev: Event) => {
		const setting = "hide" + (ev.currentTarget as HTMLInputElement).name;
		const value = (ev.currentTarget as HTMLInputElement).checked;
		let curPref = PS.prefs.chatformatting;
		curPref[setting] = value;
		PS.prefs.set("chatformatting", curPref);
		ev.preventDefault();
		ev.stopImmediatePropagation();
	};

	override render() {
		const room = this.props.room;
		const ctrl = PSView.isMac ? 'Cmd' : 'Ctrl';
		return <PSPanelWrapper room={room} width={480}><div class="pad">
			<p>Usable formatting:</p>
			<p>**<strong>bold</strong>** (<kbd>{ctrl}</kbd>+<kbd>B</kbd>)</p>
			<p>__<em>italics</em>__ (<kbd>{ctrl}</kbd>+<kbd>I</kbd>)</p>
			<p>``<code>code formatting</code>`` (<kbd>Ctrl</kbd>+<kbd>`</kbd>)</p>
			<p>~~<s>strikethrough</s>~~</p>
			<p>^^<sup>superscript</sup>^^</p>
			<p>\\<sub>subscript</sub>\\</p>
			<p>
				<label class="checkbox">
					<input
						onChange={this.handleOnChange}
						type="checkbox"
						name="greentext"
						checked={!!PS.prefs.chatformatting.hidegreentext}
					/> Suppress <span class="greentext">&gt;greentext</span>
				</label>
			</p>
			<p>
				<label class="checkbox">
					<input
						onChange={this.handleOnChange}
						type="checkbox"
						name="me"
						checked={!!PS.prefs.chatformatting.hideme}

					/> Suppress <code>/me</code> <em>action formatting</em>
				</label>
			</p>
			<p>
				<label class="checkbox">
					<input
						onChange={this.handleOnChange}
						type="checkbox"
						name="spoiler"
						checked={!!PS.prefs.chatformatting.hidespoiler}
					/> Auto-show spoilers: <span class="spoiler">these things</span>
				</label>
			</p>
			<p>
				<label class="checkbox">
					<input
						onChange={this.handleOnChange}
						type="checkbox"
						name="links"
						checked={!!PS.prefs.chatformatting.hidelinks}
					/> Make [[clickable links]] unclickable
				</label>
			</p>
			<p>
				<label class="checkbox">
					<input
						onChange={this.handleOnChange}
						type="checkbox"
						name="interstice"
						checked={!!PS.prefs.chatformatting.hideinterstice}
					/> Don't warn for untrusted links
				</label>
			</p>
			<p><button data-cmd="/close" class="button">{TL`[Done]`}</button></p>
		</div>
		</PSPanelWrapper>;
	}
}

class LeaveRoomPanel extends PSRoomPanel {
	static readonly id = 'confirmleaveroom';
	static readonly routes = ['confirmleaveroom'];
	static readonly location = 'modal-popup';
	static readonly noURL = true;

	override render() {
		const room = this.props.room;
		const parentRoomid = room.parentRoomid!;

		return <PSPanelWrapper room={room} width={480}><div class="pad">
			<p>Close <code>{parentRoomid || "ERROR"}</code>?</p>
			<p class="buttonbar">
				<button data-cmd={`/closeand /close ${parentRoomid}`} class="button autofocus">
					<strong>{TL`[Close room]`}</strong>
				</button> {}
				<button data-cmd="/close" class="button">
					{TL`[Cancel]`}
				</button>
			</p>
		</div></PSPanelWrapper>;
	}
}
class BattleOptionsPanel extends PSRoomPanel {
	static readonly id = 'battleoptions';
	static readonly routes = ['battleoptions'];
	static readonly location = 'modal-popup';
	static readonly noURL = true;

	handleForfeit = (ev: MouseEvent) => {
		const room = this.getBattleRoom();
		if (!room) return this.close();
		ev.preventDefault();
		ev.stopImmediatePropagation();
		PS.confirm(TL`Forfeiting makes you lose the battle. Are you sure?`, {
			okButton: TL`[Forfeit]`, parentElem: ev.currentTarget as HTMLElement,
		}).then(confirmed => {
			if (!confirmed) return;
			room.send('/forfeit');
			this.close();
		});
	};
	handleHardcoreMode = (ev: Event) => {
		const mode = (ev.currentTarget as HTMLInputElement).checked;
		const room = this.getBattleRoom();
		if (!room) return this.close();

		room.battle.setHardcoreMode(mode);
		if (mode) {
			room.add(`||${TL`Hardcore mode ON: Information not available in-game is now hidden.`}`);
		} else {
			room.add(`||${TL`Hardcore mode OFF: Information not available in-game is now shown.`}`);
		}
		room.update(null);
	};
	handleIgnoreSpectators = (ev: Event | boolean) => {
		const value = typeof ev === "object" ?
			(ev.currentTarget as HTMLInputElement).checked :
			ev;
		const room = this.getBattleRoom();
		if (!room) return this.close();

		room.battle.ignoreSpects = value;
		room.add(`||${room.battle.ignoreSpects ? TL`Spectators ignored.` : TL`Spectators no longer ignored.`}`);
		const chats = document.querySelectorAll<HTMLElement>('.battle-log .chat');
		const displaySetting = room.battle.ignoreSpects ? 'none' : '';
		for (const chat of chats) {
			const small = chat.querySelector('small');
			if (!small) continue;
			const text = small.innerText;
			const isPlayerChat = text.includes('\u2606') || text.includes('\u2605');
			if (!isPlayerChat) {
				chat.style.display = displaySetting;
			}
		}
		room.battle.scene.log.updateScroll();
	};
	handleIgnoreOpponent = (ev: Event | boolean) => {
		const value = typeof ev === "object" ?
			(ev.currentTarget as HTMLInputElement).checked :
			ev;
		const room = this.getBattleRoom();
		if (!room) return this.close();

		room.battle.ignoreOpponent = value;
		room.battle.resetToCurrentTurn();
	};
	handleIgnoreNicks = (ev: Event | boolean) => {
		const value = typeof ev === "object" ?
			(ev.currentTarget as HTMLInputElement).checked :
			ev;
		const room = this.getBattleRoom();
		if (!room) return this.close();

		room.battle.ignoreNicks = value;
		room.battle.resetToCurrentTurn();
	};
	handleAllSettings = (ev: Event) => {
		const setting = (ev.currentTarget as HTMLInputElement).name;
		const value = (ev.currentTarget as HTMLInputElement).checked;
		const room = this.getBattleRoom();

		switch (setting) {
		case 'autotimer': {
			PS.prefs.set('autotimer', value);
			if (value) {
				room?.send('/timer on');
			}
			break;
		}
		case 'autohardcore': {
			PS.prefs.set('autohardcore', value);
			if (room?.battle) {
				room.battle.setHardcoreMode(value);
				room.update(null);
			}
			break;
		}
		case 'spectatefromstart': {
			PS.prefs.set('spectatefromstart', value);
			break;
		}
		case 'ignoreopp': {
			PS.prefs.set('ignoreopp', value);
			this.handleIgnoreOpponent(value);
			break;
		}
		case 'ignorespects': {
			PS.prefs.set('ignorespects', value);
			this.handleIgnoreSpectators(value);
			break;
		}
		case 'ignorenicks': {
			PS.prefs.set('ignorenicks', value);
			this.handleIgnoreNicks(value);
			break;
		}
		case 'rightpanel': {
			PS.prefs.set('rightpanelbattles', value);
			break;
		}
		case 'disallowspectators': {
			PS.prefs.set('disallowspectators', value);
			PS.mainmenu.disallowSpectators = value;
			break;
		}
		}
	};
	handleBattleLayout = (ev: Event) => {
		const value = (ev.currentTarget as HTMLSelectElement).value as typeof PS.prefs.battlelayout;
		PS.prefs.set('battlelayout', value || null);
		PS.update();
	};
	getBattleRoom() {
		const battleRoom = this.props.room.getParent() as BattleRoom | null;
		return battleRoom?.battle ? battleRoom : null;
	}

	override render() {
		const room = this.props.room;
		const battleRoom = this.getBattleRoom();
		const isPlaying = !!battleRoom?.isPlaying();
		const canOfferTie = battleRoom && ((battleRoom.battle.turn >= 100 && isPlaying) || PS.user.group === '~');
		let automaticLayout: BattleLayoutPreference | null = null;
		if (battleRoom) {
			const { layout, overlayControls } = PS.chooseBattleLayout(battleRoom.width, battleRoom.height);
			automaticLayout = `${layout}${overlayControls ? '-overlay' : ''}` as BattleLayoutPreference;
		}
		return <PSPanelWrapper room={room} width={380}><div class="pad">
			{battleRoom && <>
				<p><strong>{TL`In this battle`}</strong></p>
				<p class="buttonbar">
					<button data-cmdpreview="/forfeit" onClick={this.handleForfeit} class="button" disabled={!isPlaying}>
						{TL`[Forfeit]`}
					</button> {}
					<button data-cmd="/closeand /inopener /offertie" class="button" disabled={!canOfferTie}>
						{TL`[Offer tie]`} {!canOfferTie && TL`(turn 100+)`}
					</button>
				</p>
				<p>
					<label class="checkbox">
						<input
							checked={battleRoom.battle.hardcoreMode}
							type="checkbox" onChange={this.handleHardcoreMode}
						/> {TL`Hardcore mode (hide info not shown in-game)`}
					</label>
				</p>
				<p>
					<label class="checkbox">
						<input
							checked={battleRoom.battle.ignoreSpects}
							type="checkbox" onChange={this.handleIgnoreSpectators}
						/> {TL`Ignore spectators`}
					</label>
				</p>
				<p>
					<label class="checkbox">
						<input
							checked={battleRoom.battle.ignoreOpponent}
							type="checkbox" onChange={this.handleIgnoreOpponent}
						/> {TL`Ignore opponent`}
					</label>
				</p>
				<p>
					<label class="checkbox">
						<input
							checked={battleRoom.battle?.ignoreNicks}
							type="checkbox" onChange={this.handleIgnoreNicks}
						/> {TL`Ignore nicknames`}
					</label>
				</p>
			</>}
			<p><strong>{TL`All battles`}</strong></p>
			<p>
				<label class="optlabel">{TL.label(TL`Layout`)}<select
					name="battlelayout" class="select" onChange={this.handleBattleLayout}
					value={PS.prefs.battlelayout || ''}
				>
					<option value="">
						{automaticLayout ? TL`Automatic (${battleLayoutLabel(automaticLayout)})` : TL`Automatic`}
					</option>
					<option value="side-by-side">
						{battleLayoutLabel('side-by-side')} {TL`(DESKTOP)`}
					</option>
					<option value="side-by-side-overlay">
						{battleLayoutLabel('side-by-side-overlay')}
					</option>
					<option value="top-and-bottom">
						{battleLayoutLabel('top-and-bottom')} {TL`(MOBILE VERTICAL)`}
					</option>
					<option value="top-and-bottom-overlay">
						{battleLayoutLabel('top-and-bottom-overlay')}
					</option>
					<option value="scrolling">
						{battleLayoutLabel('scrolling')}
					</option>
					<option value="scrolling-overlay">
						{battleLayoutLabel('scrolling-overlay')} {TL`(MOBILE HORIZONTAL)`}
					</option>
				</select></label>
			</p>
			<p>
				<label class="checkbox">
					<input
						name="disallowspectators" checked={PS.prefs.disallowspectators || false}
						type="checkbox" onChange={this.handleAllSettings}
					/> <abbr title={TL`You can still invite spectators by giving them the URL or using the /invite command`}>
						{TL`Invite only (hide from Battles list)`}
					</abbr>
				</label>
			</p>
			<p>
				<label class="checkbox">
					<input
						name="ignorenicks" checked={PS.prefs.ignorenicks || false}
						type="checkbox" onChange={this.handleAllSettings}
					/> {TL`Ignore Pokémon nicknames`}
				</label>
			</p>
			<p>
				<label class="checkbox">
					<input
						name="ignorespects" checked={PS.prefs.ignorespects || false}
						type="checkbox" onChange={this.handleAllSettings}
					/> {TL`Ignore spectators`}
				</label>
			</p>
			<p>
				<label class="checkbox">
					<input
						name="ignoreopp" checked={PS.prefs.ignoreopp || false}
						type="checkbox" onChange={this.handleAllSettings}
					/> {TL`Ignore opponent`}
				</label>
			</p>
			<p>
				<label class="checkbox">
					<input
						name="autotimer" checked={PS.prefs.autotimer || false}
						type="checkbox" onChange={this.handleAllSettings}
					/> {TL`Automatically start timer`}
				</label>
			</p>
			<p>
				<label class="checkbox">
					<input
						name="autohardcore" checked={PS.prefs.autohardcore || false}
						type="checkbox" onChange={this.handleAllSettings}
					/> {TL`Hardcore mode`}
				</label>
			</p>
			<p>
				<label class="checkbox">
					<input
						name="spectatefromstart" checked={!!PS.prefs.spectatefromstart}
						type="checkbox" onChange={this.handleAllSettings}
					/> {TL`Start at turn 0 when spectating battles`}
				</label>
			</p>
			{!PS.prefs.onepanel && window.innerWidth >= 800 && <p>
				<label class="checkbox">
					<input
						name="rightpanel" checked={PS.prefs.rightpanelbattles || false}
						type="checkbox" onChange={this.handleAllSettings}
					/> {TL`Open new battles in the right-side panel`}
				</label>
			</p>}
			<p class="buttonbar">
				<button data-cmd="/close" class="button">{TL`[Done]`}</button> {}
			</p>
		</div>
		</PSPanelWrapper>;
	}
}

class PopupRoom extends PSRoom {
	returnValue: unknown = this.args?.cancelValue;
	override destroy() {
		(this.args?.callback as any)?.(this.returnValue);
		super.destroy();
	}
}

class PopupPanel extends PSRoomPanel<PopupRoom> {
	static readonly id = 'popup';
	static readonly routes = ['popup-*'];
	static readonly location = 'modal-popup';
	static readonly noURL = true;
	static readonly Model = PopupRoom;

	handleSubmit = (ev: Event) => {
		ev.preventDefault();
		ev.stopImmediatePropagation();
		const room = this.props.room;
		room.returnValue = room.args?.okValue;
		const textbox = this.base!.querySelector<HTMLInputElement>('input[name=value]');
		if (textbox) {
			room.returnValue = textbox.value;
		}
		this.close();
	};
	override componentDidMount() {
		super.componentDidMount();
		const textbox = this.base!.querySelector<HTMLInputElement>('input[name=value]');
		if (!textbox) return;
		textbox.value = this.props.room.args?.value as string || '';
		textbox.select();
	}
	parseMessage(message: string) {
		if (message.startsWith('|modal|')) {
			message = message.slice(7);
			this.props.room.closable = false;
		}
		if (message.startsWith('|html|')) {
			return BattleLog.sanitizeHTML(message.slice(6));
		}
		return BattleLog.parseMessage(message);
	}

	override render() {
		const room = this.props.room;
		const okButton = room.args?.okButton as string || TL`[OK]`;
		const cancelButton = room.args?.cancelButton as string | undefined;
		const otherButtons = room.args?.otherButtons as preact.ComponentChildren;
		const value = room.args?.value as string | undefined;
		let type = (room.args?.type || (typeof value === 'string' ? 'text' : null)) as string | null;
		const inputMode = type === 'numeric' ? 'numeric' : undefined;
		if (type === 'numeric') type = 'text';
		const message = room.args?.message;
		return <PSPanelWrapper room={room} width={room.args?.width as number || 480}>
			<form class="pad" onSubmit={this.handleSubmit}>
				{message && <p
					style="white-space:pre-wrap;word-wrap:break-word"
					dangerouslySetInnerHTML={{ __html: this.parseMessage(message as string || '') }}
				></p>}
				{!!type && <p><label class="label">{room.args?.label as string || ''} <input
					name="value" type={type} inputMode={inputMode} class="textbox autofocus" style="width:100%;box-sizing:border-box"
				/></label></p>}
				<p class="buttonbar">
					<button class={`button${!type ? ' autofocus' : ''}`} type="submit" style="min-width:50px">
						<strong>{okButton}</strong>
					</button> {}
					{otherButtons} {}
					{!!cancelButton && <button class="button" data-cmd="/close" type="button">
						{cancelButton}
					</button>}
				</p>
			</form>
		</PSPanelWrapper>;
	}
}

class RoomTabListPanel extends PSRoomPanel {
	static readonly id = 'roomtablist';
	static readonly routes = ['roomtablist'];
	static readonly location = 'modal-popup';
	static readonly noURL = true;

	startingLayout = PS.prefs.onepanel;
	handleLayoutChange = (ev: Event) => {
		const checkbox = ev.currentTarget as HTMLInputElement;
		PS.prefs.onepanel = checkbox.checked ? 'vertical' : this.startingLayout;
		PS.update();
	};
	override render() {
		const verticalTabs = PS.prefs.onepanel === 'vertical';
		return <PSPanelWrapper room={this.props.room}><div class="tablist">
			<ul>
				{PS.leftRoomList.map(roomid => PSHeader.renderRoomTab(roomid, true))}
			</ul>
			<ul>
				{PS.rightRoomList.map(roomid => PSHeader.renderRoomTab(roomid, true))}
			</ul>
			<div class="pad"><label class="checkbox"><input
				type="checkbox" checked={verticalTabs} onChange={this.handleLayoutChange}
			/> Try vertical tabs</label></div>
		</div></PSPanelWrapper>;
	}
}
class BattleTimerPanel extends PSRoomPanel {
	static readonly id = 'battletimer';
	static readonly routes = ['battletimer'];
	static readonly location = 'popup';
	static readonly noURL = true;

	override render() {
		const room = this.props.room.getParent() as BattleRoom;
		return <PSPanelWrapper room={this.props.room}><div class="pad">
			{room.battle.kickingInactive ? (
				<button class="button" data-cmd="/closeand /inopener /timer stop">{TL`[Stop timer]`}</button>
			) : (
				<button class="button" data-cmd="/closeand /inopener /timer start">{TL`[Start timer]`}</button>
			)}
		</div>
		</PSPanelWrapper>;
	}
}

class RulesPanel extends PSRoomPanel<PopupRoom> {
	static readonly id = 'rules';
	static readonly routes = ['rules-*'];
	static readonly location = 'modal-popup';
	static readonly noURL = true;
	static readonly Model = PopupRoom;
	declare state: { canClose?: boolean | null, timeLeft?: number | null, timerRef?: any };

	override componentDidMount() {
		super.componentDidMount();
		const room = this.props.room;
		const isWarn = room.args?.type === 'warn';
		if (isWarn) {
			room.closable = false;
			const timerRef = setInterval(() => {
				const timeLeft = this.state.timeLeft!;
				if (timeLeft === 1) {
					clearInterval(this.state.timerRef);
					this.setState({ canClose: true, timeLeft: 0, timerRef: null });
				} else {
					this.setState({ canClose: false, timeLeft: timeLeft - 1 });
				}
			}, 1000);
			this.setState({ timeLeft: WARNING_SECONDS, canClose: false, timerRef });
		}
	}

	override componentWillUnmount(): void {
		if (this.state.timerRef) {
			clearInterval(this.state.timerRef);
		}
	}

	override render() {
		const room = this.props.room;
		const type = room.args?.type;
		const isWarn = type === 'warn';
		const message = room.args?.message as string || '';
		return <PSPanelWrapper room={room} width={room.args?.width as number || 780}>
			<div class="pad">
				{
					isWarn &&
					<p><strong style="color:red">{(BattleLog.escapeHTML(message) || 'You have been warned for breaking the rules.')}
					</strong></p>
				}
				<h2>Pok&eacute;mon Showdown Rules</h2>
				<p><b>1.</b> Be nice to people. Respect people. Don't be rude or mean to people.</p>
				<p><b>2.</b> {}
					Follow US laws (PS is based in the US). No porn (minors use PS), don't distribute pirated material, {}
					and don't slander others.</p>
				<p><b>3.</b> {}
					&nbsp;No sex. Don't discuss anything sexually explicit, not even in private messages, {}
					not even if you're both adults.</p>
				<p><b>4.</b> {}
					&nbsp;No cheating. Don't exploit bugs to gain an unfair advantage. {}
					Don't game the system (by intentionally losing against yourself or a friend in a ladder match, by timerstalling, etc). {}
					Don't impersonate staff if you're not.</p>
				<p><b>5.</b> {}
					Moderators have discretion to punish any behaviour they deem inappropriate, whether or not it's on this list. {}
					If you disagree with a moderator ruling, appeal to an administrator (a user with ~ next to their name) or {}
					<a href="https://pokemonshowdown.com/appeal">Discipline Appeals</a>.</p>
				<p>(Note: The First Amendment does not apply to PS, since PS is not a government organization.)</p>
				<p><b>Chat</b></p>
				<p><b>1.</b> {}
					Do not spam, flame, or troll. This includes advertising, raiding, {}
					asking questions with one-word answers in the lobby, {}
					and flooding the chat such as by copy/pasting logs in the lobby.</p>
				<p><b>2.</b> {}
					Don't call unnecessary attention to yourself. Don't be obnoxious. ALL CAPS and <i>formatting</i> {}
					are acceptable to emphasize things, but should be used sparingly, not all the time.</p>
				<p><b>3.</b> {}
					No minimodding: don't mod if it's not your job. Don't tell people they'll be muted, {}
					don't ask for people to be muted, {}
					and don't talk about whether or not people should be muted ('inb4 mute\, etc). {}
					This applies to bans and other punishments, too.</p>
				<p><b>4.</b> {}
					We reserve the right to tell you to stop discussing moderator decisions if you become unreasonable or belligerent</p>
				<p><b>5.</b> English only, unless specified otherwise.</p>
				<p>(Note: You can opt out of chat rules in private chat rooms and battle rooms, {}
					but only if all ROs or players agree to it.)</p>
				{
					!isWarn && <>
						<p><b>Usernames</b></p>
						<p>Your username can be chosen and changed at any time. Keep in mind:</p>
						<p><b>1.</b> Usernames may not impersonate a recognized user (a user with %, @, #, or ~ next to their name) {}
							or a famous person/organization that uses PS or is associated with Pokémon.</p>
						<p><b>2.</b> Usernames may not be derogatory or insulting in nature, to an individual or group {}
							(insulting yourself is okay as long as it's not too serious).</p>
						<p><b>3.</b> Usernames may not directly reference sexual activity, or be excessively disgusting.</p>
						<p>This policy is less restrictive than that of many places, so you might see some "borderline" nicknames {}
							that might not be accepted elsewhere. You might consider it unfair that they are allowed to keep their {}
							nickname. The fact remains that their nickname follows the above rules, and {}
							if you were asked to choose a new name, yours does not.</p>
					</>
				}
				<p class="buttonbar"><button
					name="close"
					data-cmd="/close" class="button autofocus"
					disabled={!this.state.canClose}
				> {TL`[Close]`} {this.state.timerRef && TL`(${this.state.timeLeft} sec)`}</button></p>
			</div>
		</PSPanelWrapper>;
	}
}

PS.addRoomType(
	UserPanel,
	CopaProfilePanel,
	CopaTrainerPanel,
	CopaTrainerEditorPanel,
	UserOptionsPanel,
	UserListPanel,
	VolumePanel,
	OptionsPanel,
	LoginPanel,
	AvatarsPanel,
	ChangePasswordPanel,
	RegisterPanel,
	BattleForfeitPanel,
	ReplacePlayerPanel,
	BackgroundListPanel,
	LeaveRoomPanel,
	ChatFormattingPanel,
	PopupPanel,
	RoomTabListPanel,
	BattleOptionsPanel,
	BattleTimerPanel,
	RulesPanel
);
