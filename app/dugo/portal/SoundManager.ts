export const tones = {
	offer: [587, 880, 1175, 988],
	assign: [440, 659],
	message: [784, 659],
	ok: [523, 784],
	incident: [392, 330, 392],
	cancel: [659, 494, 330],
	admin: [698, 880],
};
export type Cue = keyof typeof tones;
export const defaults = {
	enabled: false,
	volume: 45,
	offers: true,
	messages: true,
	vibrate: false,
};
export type Pref = typeof defaults;
export function preferences(scope: string): Pref {
	try {
		const p = JSON.parse(localStorage.getItem(scope) ?? "{}");
		return {
			...defaults,
			...p,
			volume: Math.max(0, Math.min(100, Number(p.volume ?? 45))),
		};
	} catch {
		return defaults;
	}
}
export class SoundManager {
	private context?: AudioContext;
	private voices = new Set<OscillatorNode>();
	private current = "";
	private priority = 0;
	private seen = new Set<string>();
	async unlock() {
		try {
			this.context ??= new AudioContext();
			await this.context.resume();
			return this.context.state === "running";
		} catch {
			return false;
		}
	}
	stop(id?: string) {
		if (id && id !== this.current) return;
		for (const v of this.voices) {
			v.disconnect();
			v.stop();
		}
		this.voices.clear();
		this.current = "";
		this.priority = 0;
	}
	dispose() {
		this.stop();
		void this.context?.close();
		this.context = undefined;
	}
	async play(
		scope: string,
		id: string,
		cue: Cue,
		p: Pref,
		expiry = Infinity,
		test = false,
	) {
		if (
			!test &&
			(!p.enabled ||
				(cue === "offer" && !p.offers) ||
				(cue === "message" && !p.messages))
		)
			return "muted";
		const context = this.context;
		if (!context || context.state !== "running") return "blocked";
		const task = () => {
			const priority = {
				offer: 5,
				incident: 4,
				assign: 3,
				cancel: 3,
				ok: 2,
				admin: 2,
				message: 1,
			}[cue];
			if (
				Date.now() >= expiry ||
				this.seen.has(id) ||
				context !== this.context ||
				this.priority > priority
			)
				return "skip";
			if (!test) {
				try {
					const key = `${scope}:played`;
					const recent: string[] = JSON.parse(
						localStorage.getItem(key) ?? "[]",
					);
					if (recent.includes(id)) return "skip";
					localStorage.setItem(key, JSON.stringify([...recent.slice(-99), id]));
				} catch {}
			}
			this.seen.add(id);
			if (this.seen.size > 200)
				this.seen.delete(this.seen.values().next().value ?? "");
			this.stop();
			this.priority = priority;
			this.current = id;
			if (
				p.vibrate &&
				["offer", "incident", "ok"].includes(cue) &&
				document.visibilityState === "visible"
			)
				navigator.vibrate?.(cue === "offer" ? 65 : 35);
			const t = context.currentTime;
			for (const [i, hz] of tones[cue].entries()) {
				const voice = context.createOscillator(),
					gain = context.createGain();
				voice.type = "sine";
				voice.frequency.value = hz;
				const start = t + i * (cue === "offer" ? 0.115 : 0.081);
				gain.gain.setValueAtTime(0, start);
				gain.gain.linearRampToValueAtTime(p.volume * 0.0016, start + 0.015);
				gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.21);
				voice.connect(gain);
				gain.connect(context.destination);
				this.voices.add(voice);
				voice.onended = () => {
					this.voices.delete(voice);
					gain.disconnect();
					if (!this.voices.size) this.priority = 0;
				};
				voice.start(start);
				voice.stop(start + 0.23);
			}
			return "played";
		};
		return navigator.locks ? navigator.locks.request(scope, task) : task();
	}
}
