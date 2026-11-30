/* eslint-disable no-restricted-syntax, no-restricted-globals */
import preact from "../js/lib/preact";
import type { CopaCampaignCrop } from "./copa-accounts";
import { CopaCropDialog } from "./panel-copa-history";

const copaProfileDefaultCrop = { x: 0, y: 0, zoom: 1 };

export function copaBannerStyle(banner: string | undefined) {
	if (!banner || !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(banner)) return undefined;
	return { backgroundImage: `linear-gradient(90deg, #091323ed, #101c31a8), url("${banner}")` };
}

export class CopaProfileImage extends preact.Component<{
	kind: 'photo' | 'banner',
	src: string,
	change: (src: string | null) => void,
	busy: (busy: boolean) => void,
}> {
	override state = { image: null as HTMLImageElement | null, pending: false, error: '' };
	private source?: HTMLImageElement;
	private crop = copaProfileDefaultCrop;
	private mounted = true;
	override componentWillUnmount() {
		this.mounted = false;
		this.release();
	}
	private async open(file?: File) {
		if (this.state.pending) return;
		this.setState({ pending: true, error: '' });
		this.props.busy(true);
		let url: string | undefined;
		try {
			if (!file && this.source) {
				this.setState({ image: this.source });
				return;
			}
			if (file && (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size > 15 * 1024 * 1024)) {
				throw new Error('Escolha um JPEG, PNG ou WebP de até 15 MiB.');
			}
			const image = new Image();
			image.crossOrigin = 'anonymous';
			if (file) url = URL.createObjectURL(file);
			image.src = url || this.props.src;
			await image.decode();
			if (image.naturalWidth * image.naturalHeight > 32000000) throw new Error('Escolha uma imagem de até 32 megapixels.');
			if (this.mounted) {
				if (url) {
					// Keep the same source available for reframing until the form closes.
					this.objectURLs.add(url);
					url = undefined;
				}
				this.setState({ image });
			}
		} catch (error) {
			if (this.mounted) this.setState({ error: (error as Error).message || 'Não foi possível abrir a imagem.' });
		} finally {
			if (url) URL.revokeObjectURL(url);
			if (this.mounted) {
				this.setState({ pending: false });
				this.props.busy(false);
			}
		}
	}
	private objectURLs = new Set<string>();
	private release(keep?: string) {
		for (const url of this.objectURLs) {
			if (url === keep) continue;
			URL.revokeObjectURL(url);
			this.objectURLs.delete(url);
		}
	}
	private dimensions(image: HTMLImageElement, crop: CopaCampaignCrop) {
		const ratio = this.props.kind === 'photo' ? 5 / 2 : 8 / 3;
		const imageRatio = image.naturalWidth / image.naturalHeight;
		return {
			width: Math.max(1, imageRatio / ratio) * crop.zoom,
			height: Math.max(1, ratio / imageRatio) * crop.zoom,
		};
	}
	private close(image: HTMLImageElement, crop?: CopaCampaignCrop) {
		if (!crop) {
			this.release(this.source?.src);
			this.setState({ image: null });
			return;
		}
		try {
			const photo = this.props.kind === 'photo';
			const canvas = document.createElement('canvas');
			canvas.width = photo ? 600 : 480;
			canvas.height = photo ? 240 : 180;
			const ctx = canvas.getContext('2d')!;
			const { width, height } = this.dimensions(image, crop);
			ctx.fillStyle = '#101d32';
			ctx.fillRect(0, 0, canvas.width, canvas.height);
			ctx.drawImage(image, (0.5 + crop.x - width / 2) * canvas.width, (0.5 + crop.y - height / 2) * canvas.height,
				width * canvas.width, height * canvas.height);
			const max = photo ? 174780 : 6800;
			for (const quality of [0.86, 0.72, 0.56, 0.4, 0.24, 0.15, 0.06]) {
				const src = canvas.toDataURL('image/jpeg', quality);
				if (src.length > max) continue;
				this.source = image;
				this.crop = crop;
				this.release(image.src);
				this.props.change(src);
				this.setState({ image: null, error: '' });
				return;
			}
			throw new Error('Imagem grande demais.');
		} catch {
			this.setState({ image: null, error: 'Não foi possível preparar esse recorte. Experimente outra imagem.' });
			this.release(this.source?.src);
		}
	}

	override render() {
		const { kind, src } = this.props;
		const photo = kind === 'photo';
		const { image, pending, error } = this.state;
		return <section class="copa-profile-image" aria-label={photo ? 'Foto de torneio' : 'Fundo do cabeçalho'}>
			<h3>{photo ? 'Foto de torneio · 5:2' : 'Fundo do cabeçalho'}</h3>
			{photo ? (src ? <img class="copa-profile-photo-preview" src={src} alt="Prévia da foto de torneio" /> :
			<p>Nenhuma foto de torneio.</p>) : null}
			<div class="copa-trainer-actions">
				<label class="copa-profile-image-file">{photo ? 'Escolher foto' : 'Escolher fundo'}
					<input
						type="file" accept="image/jpeg,image/png,image/webp" disabled={pending} onChange={ev => {
							const input = ev.currentTarget as HTMLInputElement;
							const file = input.files?.[0];
							input.value = '';
							if (file) void this.open(file);
						}}
					/>
				</label>
				{src && <>
					<button type="button" class="button" disabled={pending} onClick={() => { void this.open(); }}>
						Editar enquadramento
					</button>
					<button
						type="button" class="button" disabled={pending} onClick={() => {
							this.source = undefined;
							this.release();
							this.props.change(null);
							this.setState({ error: '' });
						}}
					>{photo ? 'Remover foto' : 'Restaurar azul-marinho'}</button>
				</>}
			</div>
			{error && <p role="alert">{error}</p>}
			{image && <CopaCropDialog
				title={photo ? 'Enquadrar foto de torneio' : 'Enquadrar fundo do cabeçalho'}
				initialCrop={image === this.source ? this.crop : copaProfileDefaultCrop} aspectRatio={photo ? 5 / 2 : 8 / 3}
				limit={crop => {
					const { width, height } = this.dimensions(image, crop);
					const x = (width - 1) / 2, y = (height - 1) / 2;
					return { ...crop, x: Math.max(-x, Math.min(x, crop.x)), y: Math.max(-y, Math.min(y, crop.y)) };
				}}
				image={crop => {
					const { width, height } = this.dimensions(image, crop);
					return <img
						class="copa-profile-crop-image" src={image.src} alt="" draggable={false} style={{
							width: `${width * 100}%`, height: `${height * 100}%`,
							left: `${(0.5 + crop.x - width / 2) * 100}%`, top: `${(0.5 + crop.y - height / 2) * 100}%`,
						}}
					/>;
				}}
				close={crop => this.close(image, crop)}
			/>}
		</section>;
	}
}
