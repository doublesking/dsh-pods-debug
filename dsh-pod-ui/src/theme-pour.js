/**
 * Liquid Theme Reveal（液体主题切换）动画模块（纯视觉动画，零外部依赖，无音效）。
 *
 * 核心机制：
 * 1. 双层揭示：原主题保留在 `::view-transition-old(root)`，新主题在 `::view-transition-new(root)`，
 *    通过动态 `<clipPath id="cc-liquid-clip">`（`clip-path: url(#cc-liquid-clip)`）单条闭合 `<path>` 揭示新主题。
 * 2. 四阶段纯函数几何（默认总时长 1200ms，浅→深与深→浅均支持）：
 *    - A 下探（0–180ms）：细长液柱（宽 3–8px，摆动 ≤ 6px）从按钮底边流出，带粗细变化与分离液滴。
 *    - B 触底（180–320ms）：落底产生 6–10 个向外飞溅液滴与局部涟漪（半径 ≤ 80px）。
 *    - C 上涨（320–1000ms）：底部积聚形成叠加 2–3 个正弦波的液面（振幅 ≤ 24px）自下而上涨至顶部。
 *    - D 收尾（1000–1200ms）：液面完全覆盖视口，提交主题并清理临时层。
 * 3. 单一 `requestAnimationFrame` 循环每帧仅更新 `<path d>` 属性，不触发布局重测与 React 重渲染；
 *    支持 `window.__LOOP`、`window.__render(t)` 及 `?rec` 录制模式。
 */

/** @typedef {"light" | "dark"} ThemeDirection */
/** @typedef {"pour" | "splash" | "rise" | "settle"} PourPhase */

/**
 * @typedef {Object} PourProgressState
 * @property {number} progress - 归一化进度 [0, 1]
 * @property {PourPhase} phase - 当前阶段
 * @property {number} levelY - 当前基础液面 Y 坐标（px，0 为视口顶部，height 为视口底部）
 * @property {ThemeDirection} direction - 目标主题方向
 */

/**
 * @typedef {Object} PourOptions
 * @property {Element | null} [originEl] - 触发注水的按钮元素（取其底边中心作为流出起点）
 * @property {ThemeDirection} [direction="dark"] - 目标主题方向
 * @property {() => void | Promise<void>} applyTheme - 实际执行主题切换的回调
 * @property {number} [duration=1200] - 动画总时长（ms）
 * @property {(t: number) => number} [easing] - 可选进度缓动函数
 * @property {number} [maxPathPoints=220] - 每帧 path 点数上限
 * @property {boolean} [respectReducedMotion=true] - 是否尊重 prefers-reduced-motion
 * @property {(direction: ThemeDirection) => void} [onStart] - 动画开始回调
 * @property {(state: PourProgressState) => void} [onProgress] - 进度回调
 * @property {() => void} [onFinish] - 动画正常结束回调
 * @property {(meta?: { elapsed: number, interrupted: boolean }) => void} [onCancel] - 动画被中断/取消回调
 */

const DEFAULT_DURATION_MS = 1200;
const MAX_POINTS_DEFAULT = 220;
const CLIP_SVG_ID = "cc-liquid-svg";
const CLIP_ID = "cc-liquid-clip";
const CLIP_PATH_ID = "cc-liquid-path";
const VT_STYLE_ID = "cc-theme-pour-vt-style";

/** @returns {boolean} */
export function supportsViewTransition() {
	return typeof document !== "undefined" && typeof document.startViewTransition === "function";
}

/** @returns {boolean} */
export function supportsSvgClipPath() {
	if (typeof CSS === "undefined" || typeof CSS.supports !== "function") return true;
	return CSS.supports("clip-path", "url(#x)") || CSS.supports("-webkit-clip-path", "url(#x)");
}

/** @returns {boolean} */
export function prefersReducedMotion() {
	return typeof window !== "undefined" && typeof window.matchMedia === "function"
		&& window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * @param {number} v
 * @param {number} min
 * @param {number} max
 * @returns {number}
 */
function clamp(v, min, max) {
	return v < min ? min : v > max ? max : v;
}

/** @param {number} t */
function easeInOutCubic(t) {
	return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

/** @param {number} t */
function easeOutCubic(t) {
	return 1 - Math.pow(1 - t, 3);
}

/**
 * 统计 SVG path 字符串中的坐标点（命令节点）数量。
 * @param {string} d
 * @returns {number}
 */
export function countPathPoints(d) {
	if (typeof d !== "string" || d === "") return 0;
	const matches = d.match(/[MLQTCSAZ]/gi);
	return matches ? matches.length : 0;
}

/**
 * 解析液体流出起点：取按钮水平中心、底边 Y 坐标（从按钮下方流出）；不可见或缺失时回退到左下角。
 * @param {Element | null | undefined} originEl
 * @param {number} width
 * @param {number} height
 * @returns {{ x: number, y: number }}
 */
export function resolveOrigin(originEl, width, height) {
	if (originEl && typeof originEl.getBoundingClientRect === "function") {
		const r = originEl.getBoundingClientRect();
		if (r.width > 0 && r.height > 0) {
			const x = clamp(r.left + r.width / 2, 12, Math.max(12, width - 12));
			const baseY = r.bottom < height * 0.5 ? Math.max(r.bottom + 8, 56) : r.bottom;
			return {
				x,
				y: clamp(baseY, 12, Math.max(12, height - 12))
			};
		}
	}
	return { x: Math.min(36, width * 0.15), y: Math.max(16, height - 20) };
}

/**
 * 生成一个轻量圆形闭合子路径（4 点菱形/贝塞尔近似，保证点数可控且圆润）。
 * @param {number} cx
 * @param {number} cy
 * @param {number} r
 * @returns {string}
 */
function dropletSubpath(cx, cy, r) {
	const k = +(r * 0.5523).toFixed(1);
	const x0 = +cx.toFixed(1);
	const y0 = +cy.toFixed(1);
	const rr = +r.toFixed(1);
	return `M ${x0} ${(y0 - rr).toFixed(1)} `
		+ `C ${(x0 + k).toFixed(1)} ${(y0 - rr).toFixed(1)} ${(x0 + rr).toFixed(1)} ${(y0 - k).toFixed(1)} ${(x0 + rr).toFixed(1)} ${y0} `
		+ `C ${(x0 + rr).toFixed(1)} ${(y0 + k).toFixed(1)} ${(x0 + k).toFixed(1)} ${(y0 + rr).toFixed(1)} ${x0} ${(y0 + rr).toFixed(1)} `
		+ `C ${(x0 - k).toFixed(1)} ${(y0 + rr).toFixed(1)} ${(x0 - rr).toFixed(1)} ${(y0 + k).toFixed(1)} ${(x0 - rr).toFixed(1)} ${y0} `
		+ `C ${(x0 - rr).toFixed(1)} ${(y0 - k).toFixed(1)} ${(x0 - k).toFixed(1)} ${(y0 - rr).toFixed(1)} ${x0} ${(y0 - rr).toFixed(1)} Z`;
}

/**
 * 纯函数计算当前时刻的液体联合轮廓闭合 path（浅→深、深→浅统一由按钮下方流出并从底向上淹没）。
 *
 * 时序（按默认 duration=1200ms 映射归一化进度 p ∈ [0, 1]）：
 * - A 下探：p ∈ [0, 0.15)      (0–180ms)
 * - B 触底：p ∈ [0.15, 0.2667) (180–320ms)
 * - C 上涨：p ∈ [0.2667, 0.8333) (320–1000ms)
 * - D 收尾：p ∈ [0.8333, 1.0]  (1000–1200ms)
 *
 * @param {number} progress
 * @param {number} width
 * @param {number} height
 * @param {number} originX
 * @param {number} originY
 * @param {ThemeDirection} [direction="dark"]
 * @param {number} [maxPathPoints=220]
 * @returns {{ phase: PourPhase, levelY: number, pathData: string, clipPath: string, meniscusPath: string, pointCount: number }}
 */
export function computePourGeometry(progress, width, height, originX, originY, direction = "dark", maxPathPoints = MAX_POINTS_DEFAULT) {
	void direction;
	const p = clamp(progress, 0, 1);
	const w = Math.max(1, width);
	const h = Math.max(1, height);
	const ox = clamp(originX, 8, w - 8);
	const oy = clamp(originY, 8, h - 8);

	const topCap = -36;
	const bottomCap = h + 40;

	// 阶段划分（对应 1200ms 下的 180 / 320 / 1000 / 1200ms）
	const P_POUR_END = 180 / 1200;    // 0.15
	const P_SPLASH_END = 320 / 1200;  // 0.2667
	const P_RISE_END = 1000 / 1200;   // 0.8333

	/** @type {PourPhase} */
	let phase = "rise";
	if (p < P_POUR_END) phase = "pour";
	else if (p < P_SPLASH_END) phase = "splash";
	else if (p >= P_RISE_END) phase = "settle";

	// 液面从底部上涨至顶部（阶段 C 主上涨 + 阶段 D 覆盖收尾）
	let riseT = 0;
	if (p >= P_POUR_END) {
		const local = clamp((p - P_POUR_END) / (0.96 - P_POUR_END), 0, 1);
		riseT = easeInOutCubic(local);
	}
	const levelY = h - (h - topCap) * riseT;

	// 收尾完全覆盖视口（p >= 0.96）
	if (p >= 0.96) {
		const fullPath = `M -8 ${topCap} L ${(w + 8).toFixed(1)} ${topCap} L ${(w + 8).toFixed(1)} ${bottomCap.toFixed(1)} L -8 ${bottomCap.toFixed(1)} Z`;
		return {
			phase: "settle",
			levelY: topCap,
			pathData: fullPath,
			clipPath: `path("${fullPath}")`,
			meniscusPath: "",
			pointCount: countPathPoints(fullPath)
		};
	}

	// 根据点数上限动态控制波面采样分段数，确保总点数 ≤ maxPathPoints
	const segments = clamp(Math.floor((maxPathPoints - 80) / 2), 14, w < 640 ? 18 : 26);

	// 2–3 个正弦波叠加（振幅 ≤ 24px），触底后渐入、收尾时渐平
	const waveIn = clamp((p - P_POUR_END) / 0.12, 0, 1);
	const waveOut = p > 0.80 ? clamp((0.96 - p) / 0.16, 0, 1) : 1;
	const ampEnv = waveIn * waveOut;
	const maxAmp = Math.min(22, Math.max(8, h * 0.022)) * ampEnv;

	// 局部涟漪（触底 B 阶段，半径 ≤ 80px）
	const rippleR = Math.min(80, Math.max(36, w * 0.16));
	const splashT = p >= P_POUR_END ? clamp((p - P_POUR_END) / (P_SPLASH_END - P_POUR_END), 0, 1) : 0;
	const rippleEnv = p >= P_POUR_END && p < 0.55 ? Math.sin(clamp((p - P_POUR_END) / 0.40, 0, 1) * Math.PI) : 0;

	const phase1 = p * Math.PI * 5.0;
	const phase2 = p * Math.PI * 8.4;
	const phase3 = p * Math.PI * 12.2;

	const surfacePoints = [];
	for (let i = 0; i <= segments; i++) {
		const u = i / segments;
		const x = +(u * w).toFixed(1);
		const dx = Math.abs(x - ox);
		const ripple = dx <= rippleR
			? Math.cos((dx / rippleR) * Math.PI * 0.5) * Math.sin((dx / 14) - splashT * Math.PI * 4) * (10 * rippleEnv)
			: 0;
		const wave = Math.sin(u * Math.PI * 3.2 - phase1) * (maxAmp * 0.55)
			+ Math.sin(u * Math.PI * 6.4 + phase2) * (maxAmp * 0.28)
			+ Math.cos(u * Math.PI * 10.5 - phase3) * (maxAmp * 0.17);
		const y = +(levelY + wave + ripple).toFixed(1);
		surfacePoints.push({ x, y });
	}

	const parts = [];

	// 1. 阶段 A–C：液柱从按钮底边（oy）流出，宽度 3–8px（半宽 1.5–4.0px），横向摆动 ≤ 6px
	const streamTargetY = Math.min(h + 2, levelY + 4);
	if (p < 0.78 && streamTargetY > oy) {
		const reachT = easeOutCubic(clamp(p / P_POUR_END, 0, 1));
		const fadeOut = p > 0.55 ? clamp(1 - (p - 0.55) / 0.23, 0, 1) : 1;
		const tipY = oy + (streamTargetY - oy) * reachT;
		const midY = (oy + tipY) * 0.5;
		// 粗细变化：顶部略收腰，中段波动，底端微胀（总宽度始终控制在 3–8px）
		const neckHalfW = Math.max(1.5, 2.2 * fadeOut);
		const midHalfW = Math.max(1.5, (2.8 + 0.8 * Math.sin(p * Math.PI * 10)) * fadeOut);
		const botHalfW = Math.max(1.6, 3.8 * fadeOut);
		const sway = Math.sin(p * Math.PI * 7.0) * Math.min(5.5, 4.5 * fadeOut);
		if (tipY > oy + 2) {
			parts.push(
				`M ${(ox - neckHalfW).toFixed(1)} ${oy.toFixed(1)} `
				+ `L ${(ox + neckHalfW).toFixed(1)} ${oy.toFixed(1)} `
				+ `Q ${(ox + sway + midHalfW).toFixed(1)} ${midY.toFixed(1)} ${(ox + sway + botHalfW).toFixed(1)} ${tipY.toFixed(1)} `
				+ `L ${(ox + sway - botHalfW).toFixed(1)} ${tipY.toFixed(1)} `
				+ `Q ${(ox + sway - midHalfW).toFixed(1)} ${midY.toFixed(1)} ${(ox - neckHalfW).toFixed(1)} ${oy.toFixed(1)} Z`
			);
		}
		// 液柱分离小液滴（2 颗沿着液柱下落）
		if (p >= 0.03 && p < 0.30 && tipY > oy + 24) {
			const d1 = clamp((p - 0.03) / 0.14, 0, 1);
			const d2 = clamp((p - 0.07) / 0.16, 0, 1);
			for (const [dt, side, r] of [[d1, -1, 2.2], [d2, 1, 1.8]]) {
				if (dt > 0 && dt < 1) {
					const dy = oy + (tipY - oy) * (0.25 + 0.72 * dt);
					const dx = ox + sway * dt + side * (5.5 + 2.0 * dt);
					parts.push(dropletSubpath(dx, dy, r * (1 - 0.3 * dt)));
				}
			}
		}
	}

	// 2. 底部积聚池（A 末段到 B）与波浪主体（B 之后持续涨潮至顶部）
	if (p < P_POUR_END) {
		// 刚要触底时的微隆起（确保边界平滑衔接）
		const pre = clamp((p - 0.10) / 0.05, 0, 1);
		if (pre > 0) {
			const rx = Math.max(12, Math.min(rippleR, 18 + 48 * pre));
			const ry = 3 + 7 * pre;
			parts.push(
				`M ${(ox - rx).toFixed(1)} ${bottomCap.toFixed(1)} `
				+ `Q ${ox.toFixed(1)} ${(h - ry).toFixed(1)} ${(ox + rx).toFixed(1)} ${bottomCap.toFixed(1)} Z`
			);
		}
	} else {
		let d = `M 0 ${surfacePoints[0].y}`;
		for (let i = 1; i < surfacePoints.length; i++) {
			const prev = surfacePoints[i - 1];
			const curr = surfacePoints[i];
			const midX = +((prev.x + curr.x) * 0.5).toFixed(1);
			const midY = +((prev.y + curr.y) * 0.5).toFixed(1);
			d += ` Q ${prev.x} ${prev.y} ${midX} ${midY}`;
		}
		const last = surfacePoints[segments];
		d += ` L ${last.x} ${last.y} L ${w.toFixed(1)} ${bottomCap.toFixed(1)} L 0 ${bottomCap.toFixed(1)} Z`;
		parts.push(d);
	}

	// 3. 阶段 B 触底飞溅：向外 8 个液滴（满足 6–10 个要求）
	if (p >= P_POUR_END && p <= 0.42) {
		const sp = clamp((p - P_POUR_END) / (0.42 - P_POUR_END), 0, 1);
		const arc = Math.sin(sp * Math.PI);
		const drops = [
			{ vx: -72, vy: 34, r: 3.0 },
			{ vx: -50, vy: 46, r: 3.4 },
			{ vx: -28, vy: 28, r: 2.4 },
			{ vx: -12, vy: 38, r: 2.2 },
			{ vx: 14, vy: 40, r: 2.5 },
			{ vx: 32, vy: 30, r: 2.8 },
			{ vx: 54, vy: 44, r: 3.2 },
			{ vx: 76, vy: 32, r: 2.6 }
		];
		for (const drop of drops) {
			const cx = clamp(ox + drop.vx * (0.2 + 0.8 * sp), 4, w - 4);
			const idx = clamp(Math.round((cx / w) * segments), 0, segments);
			const baseY = surfacePoints[idx]?.y ?? levelY;
			const cy = baseY - drop.vy * arc - 2;
			const r = Math.max(1.2, drop.r * (1 - 0.4 * sp));
			parts.push(dropletSubpath(cx, cy, r));
		}
	}

	let meniscusPath = "";
	if (p >= P_POUR_END && p < 0.96) {
		meniscusPath = `M 0 ${surfacePoints[0].y}`;
		for (let i = 1; i < surfacePoints.length; i++) {
			const prev = surfacePoints[i - 1];
			const curr = surfacePoints[i];
			const midX = +((prev.x + curr.x) * 0.5).toFixed(1);
			const midY = +((prev.y + curr.y) * 0.5).toFixed(1);
			meniscusPath += ` Q ${prev.x} ${prev.y} ${midX} ${midY}`;
		}
		meniscusPath += ` L ${surfacePoints[segments].x} ${surfacePoints[segments].y}`;
	}

	const pathData = parts.join(" ");
	return {
		phase,
		levelY,
		pathData,
		clipPath: `path("${pathData}")`,
		meniscusPath,
		pointCount: countPathPoints(pathData)
	};
}

/**
 * 同步将主题属性写入 DOM（确保 startViewTransition 回调内立即生效）。
 * @param {ThemeDirection} direction
 */
export function syncThemeDomAttribute(direction) {
	if (typeof document === "undefined") return;
	const isDark = direction === "dark";
	document.documentElement?.toggleAttribute("data-ds-dark-theme", isDark);
	document.body?.toggleAttribute("data-ds-dark-theme", isDark);
	if (document.documentElement) {
		document.documentElement.dataset.theme = direction;
		document.documentElement.style.colorScheme = isDark ? "dark" : "light";
	}
}

const VT_CSS = `
html[data-cc-pouring],
html[data-cc-pouring] *,
html[data-cc-pouring] *::before,
html[data-cc-pouring] *::after {
	transition: none !important;
}
::view-transition-group(root) {
	animation: none !important;
}
::view-transition-image-pair(root) {
	isolation: isolate;
}
::view-transition-old(root),
::view-transition-new(root) {
	animation: none !important;
	mix-blend-mode: normal !important;
	display: block;
}
::view-transition-old(root) {
	z-index: 1;
}
::view-transition-new(root) {
	z-index: 2;
	clip-path: url(#${CLIP_ID});
	-webkit-clip-path: url(#${CLIP_ID});
}
`;

/**
 * 判断 URL 是否处于 `?rec` 逐帧录制模式。
 * @returns {boolean}
 */
function isRecordMode() {
	if (typeof location === "undefined") return false;
	try {
		return new URLSearchParams(location.search).has("rec");
	} catch {
		return false;
	}
}

/**
 * 创建可复用、支持中断清理与帧精确渲染接口（`window.__LOOP` / `window.__render(t)`）的液体切换控制器。
 */
export function createThemePour() {
	let activeRun = null;

	function ensureClipSvg() {
		if (typeof document === "undefined") return null;
		let svg = document.getElementById(CLIP_SVG_ID);
		if (!svg) {
			const svgNS = "http://www.w3.org/2000/svg";
			svg = document.createElementNS(svgNS, "svg");
			svg.id = CLIP_SVG_ID;
			svg.setAttribute("aria-hidden", "true");
			svg.setAttribute("width", "0");
			svg.setAttribute("height", "0");
			Object.assign(svg.style, {
				position: "fixed",
				width: "0px",
				height: "0px",
				pointerEvents: "none",
				overflow: "hidden"
			});
			const defs = document.createElementNS(svgNS, "defs");
			const clipPath = document.createElementNS(svgNS, "clipPath");
			clipPath.id = CLIP_ID;
			clipPath.setAttribute("clipPathUnits", "userSpaceOnUse");
			const path = document.createElementNS(svgNS, "path");
			path.id = CLIP_PATH_ID;
			clipPath.appendChild(path);
			defs.appendChild(clipPath);
			svg.appendChild(defs);
			document.body.appendChild(svg);
		}
		return document.getElementById(CLIP_PATH_ID);
	}

	function cleanupDom() {
		if (typeof document === "undefined") return;
		document.documentElement.removeAttribute("data-cc-pouring");
		document.getElementById(VT_STYLE_ID)?.remove();
		document.getElementById(CLIP_SVG_ID)?.remove();
	}

	function teardownRun(run, interrupted) {
		if (activeRun === run) activeRun = null;
		run.done = true;
		if (run.rafId) cancelAnimationFrame(run.rafId);
		run.unbindListeners?.();
		try {
			run.keepAliveOld?.cancel?.();
			run.keepAliveNew?.cancel?.();
			run.transition?.skipTransition?.();
		} catch {}
		cleanupDom();
		if (interrupted) {
			run.onCancel?.({ elapsed: Math.max(0, performance.now() - run.startAt), interrupted: true });
		}
	}

	function cancel() {
		if (activeRun === null) return;
		const run = activeRun;
		run.cancelled = true;
		teardownRun(run, true);
	}

	// 初始化帧精确接口默认值（未开始动画时也能安全探测 __LOOP 与 __render）
	if (typeof window !== "undefined") {
		if (typeof window.__LOOP !== "number") window.__LOOP = DEFAULT_DURATION_MS;
		if (typeof window.__render !== "function") {
			window.__render = (t) => {
				const w = window.innerWidth || 1280;
				const h = window.innerHeight || 800;
				const dur = typeof window.__LOOP === "number" && window.__LOOP > 0 ? window.__LOOP : DEFAULT_DURATION_MS;
				const p = clamp(t / dur, 0, 1);
				return computePourGeometry(p, w, h, w - 36, 48, "dark");
			};
		}
	}

	/**
	 * 执行一次从按钮下方流出的液体主题切换。
	 * @param {PourOptions} options
	 * @returns {Promise<{ ok: boolean, degraded: boolean, reason?: string }>}
	 */
	async function pour(options) {
		const {
			originEl = null,
			direction = "dark",
			applyTheme,
			duration = DEFAULT_DURATION_MS,
			easing = null,
			maxPathPoints = MAX_POINTS_DEFAULT,
			respectReducedMotion = true,
			onStart,
			onProgress,
			onFinish,
			onCancel
		} = options ?? {};

		if (typeof applyTheme !== "function") {
			throw new TypeError("createThemePour().pour requires an applyTheme function");
		}

		if (activeRun !== null) cancel();

		const reduced = respectReducedMotion && prefersReducedMotion();
		if (reduced || !supportsViewTransition() || !supportsSvgClipPath()) {
			syncThemeDomAttribute(direction);
			await applyTheme();
			return {
				ok: true,
				degraded: true,
				reason: reduced ? "reduced-motion" : !supportsViewTransition() ? "unsupported" : "clip-path-unsupported"
			};
		}

		const viewW = window.innerWidth;
		const viewH = window.innerHeight;
		const rawOrigin = resolveOrigin(originEl, viewW, viewH);

		const run = {
			cancelled: false,
			done: false,
			rafId: 0,
			startAt: performance.now(),
			transition: null,
			keepAliveOld: null,
			keepAliveNew: null,
			unbindListeners: null,
			onCancel
		};
		activeRun = run;

		let styleTag = document.getElementById(VT_STYLE_ID);
		if (!styleTag) {
			styleTag = document.createElement("style");
			styleTag.id = VT_STYLE_ID;
			styleTag.textContent = VT_CSS;
			document.head.appendChild(styleTag);
		}
		const pathEl = ensureClipSvg();
		document.documentElement.setAttribute("data-cc-pouring", direction);

		try {
			const transition = document.startViewTransition(async () => {
				syncThemeDomAttribute(direction);
				await applyTheme();
				syncThemeDomAttribute(direction);
				void document.documentElement.offsetHeight;
			});
			run.transition = transition;
			await transition.ready;
		} catch (error) {
			teardownRun(run, false);
			if (!run.cancelled) {
				syncThemeDomAttribute(direction);
				await applyTheme();
				return { ok: true, degraded: true, reason: error?.message ?? "view-transition-failed" };
			}
			return { ok: false, degraded: true, reason: "cancelled" };
		}

		if (run.cancelled) return { ok: false, degraded: false, reason: "cancelled" };

		// 动画开始时测一次快照尺寸，后续 rAF 内不逐帧读取布局
		const vtStyle = getComputedStyle(document.documentElement, "::view-transition-group(root)");
		const vtW = parseFloat(vtStyle?.width);
		const vtH = parseFloat(vtStyle?.height);
		const w = Number.isFinite(vtW) && vtW > 0 ? vtW : viewW;
		const h = Number.isFinite(vtH) && vtH > 0 ? vtH : Math.max(viewH, document.documentElement.clientHeight);
		const ox = rawOrigin.x * (w / Math.max(1, viewW));
		const oy = rawOrigin.y * (h / Math.max(1, viewH));

		// 保活 View Transition 伪元素直到我们主动结束
		try {
			run.keepAliveOld = document.documentElement.animate(
				{ opacity: [1, 1] },
				{ duration: duration + 120, pseudoElement: "::view-transition-old(root)", fill: "forwards" }
			);
			run.keepAliveNew = document.documentElement.animate(
				{ opacity: [1, 1] },
				{ duration: duration + 120, pseudoElement: "::view-transition-new(root)", fill: "forwards" }
			);
		} catch {}

		const renderAt = (t) => {
			const rawP = clamp(t / duration, 0, 1);
			const p = typeof easing === "function" ? clamp(easing(rawP), 0, 1) : rawP;
			const geo = computePourGeometry(p, w, h, ox, oy, direction, maxPathPoints);
			if (pathEl) pathEl.setAttribute("d", geo.pathData);
			onProgress?.({
				progress: p,
				phase: geo.phase,
				levelY: geo.levelY,
				direction
			});
			return geo;
		};

		if (typeof window !== "undefined") {
			window.__LOOP = duration;
			window.__render = (t) => renderAt(t);
		}

		renderAt(0);
		onStart?.(direction);

		const recMode = isRecordMode();
		if (recMode) {
			return { ok: true, degraded: false, reason: "record-mode" };
		}

		return new Promise((resolve) => {
			const finish = () => {
				if (run.done || run.cancelled) return;
				renderAt(duration);
				teardownRun(run, false);
				onFinish?.();
				resolve({ ok: true, degraded: false });
			};

			const onResizeOrHide = () => {
				if (run.done || run.cancelled) return;
				if (typeof document !== "undefined" && document.hidden) finish();
				else if (!document.hidden) finish();
			};
			window.addEventListener("resize", onResizeOrHide);
			document.addEventListener("visibilitychange", onResizeOrHide);
			run.unbindListeners = () => {
				window.removeEventListener("resize", onResizeOrHide);
				document.removeEventListener("visibilitychange", onResizeOrHide);
			};

			run.startAt = performance.now();
			const step = (now) => {
				if (run.cancelled || run.done) {
					resolve({ ok: false, degraded: false, reason: "cancelled" });
					return;
				}
				const elapsed = now - run.startAt;
				renderAt(elapsed);
				if (elapsed < duration) {
					run.rafId = requestAnimationFrame(step);
				} else {
					finish();
				}
			};
			run.rafId = requestAnimationFrame(step);
		});
	}

	return {
		pour,
		cancel,
		isAnimating: () => activeRun !== null,
		dispose: cancel
	};
}
