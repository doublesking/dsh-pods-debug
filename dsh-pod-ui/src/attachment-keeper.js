/**
 * 输入框未发送附件的暂存（纯逻辑，不碰 DOM）。
 *
 * dsh 切换会话时会销毁该会话的输入框状态，保存下来的草稿只有文字，附件随之丢失。
 * 这里按会话记住用户加进输入框的浏览器 File，并对照输入框里实际还显示的附件做核对：
 * 用户删掉或已发送的不再保留；切回会话时，把输入框里缺的那些交给调用方重新加回去。
 * 只在内存里，刷新页面后清空。
 */

/** @typedef {{ names: string[], images: number[] }} RailSnapshot 输入框附件栏里还在的文件名和图片字节数（图片缩略图没有名字，按字节数认） */

/** dsh 把浏览器声明为图片的文件放进图片缩略图，其余是文件卡片（卡片标题即文件名）。 */
export function isImageFile(file) {
	return typeof file?.type === "string" && file.type.startsWith("image/");
}

/**
 * @param {{ now?: () => number, pendingMs?: number }} [options]
 *   pendingMs：刚加进来、还没在附件栏出现的文件最多等这么久（只算输入框挂在该会话上的时间，切走期间不计）；超时仍没出现，视为被 dsh 拒收。
 */
export function createAttachmentKeeper({ now = () => Date.now(), pendingMs = 15000 } = {}) {
	/** @type {Map<string, { file: File, image: boolean, seen: boolean, waited: number, since: number | null }[]>} */
	const bySession = new Map();

	const entriesOf = (sessionId) => bySession.get(sessionId) ?? [];
	// 还没出现时已等了多久：之前挂着时累计的，加上这次挂上以来的
	const elapsed = (entry, at) => entry.waited + (entry.since === null ? 0 : at - entry.since);
	const waiting = (at) => ({ seen: false, waited: 0, since: at });
	const store = (sessionId, entries) => {
		if (entries.length === 0) bySession.delete(sessionId);
		else bySession.set(sessionId, entries);
	};

	/** 逐个对照附件栏：返回每条记录此刻是否还在栏里（文件按名字、图片按字节数，各自一一配对）。 */
	function match(entries, rail) {
		const count = (keys) => {
			const left = new Map();
			for (const key of keys) left.set(key, (left.get(key) ?? 0) + 1);
			return left;
		};
		const names = count(rail.names);
		const images = count(rail.images);
		return entries.map((entry) => {
			const pool = entry.image ? images : names;
			const key = entry.image ? entry.file.size : entry.file.name;
			const left = pool.get(key) ?? 0;
			if (left <= 0) return false;
			pool.set(key, left - 1);
			return true;
		});
	}

	return {
		/** 用户往这个会话的输入框里加了文件。 */
		intake(sessionId, files) {
			if (!sessionId || files.length === 0) return;
			const at = now();
			store(sessionId, [...entriesOf(sessionId), ...files.map((file) => ({ file, image: isImageFile(file), ...waiting(at) }))]);
		},

		/** 输入框仍挂在这个会话上时，按附件栏现状更新：出现过又不见了的（删掉或已发送）不再保留。 */
		reconcile(sessionId, rail) {
			const entries = entriesOf(sessionId);
			if (entries.length === 0) return;
			const present = match(entries, rail);
			const at = now();
			const next = [];
			entries.forEach((entry, i) => {
				if (present[i]) next.push({ ...entry, seen: true });
				else if (!entry.seen && elapsed(entry, at) < pendingMs) next.push(entry);
			});
			store(sessionId, next);
		},

		/** 切回会话时：附件栏里缺了哪些就返回哪些，调用方重新加回输入框；返回的记录重新进入等待出现的状态。 */
		restorePlan(sessionId, rail) {
			const at = now();
			// 从没在附件栏出现过、又已等过 pendingMs 的，是被 dsh 拒收的：不再重试
			const entries = entriesOf(sessionId).filter((entry) => entry.seen || elapsed(entry, at) < pendingMs);
			store(sessionId, entries);
			if (entries.length === 0) return [];
			const present = match(entries, rail);
			const missing = [];
			store(sessionId, entries.map((entry, i) => {
				if (present[i]) return entry.seen ? entry : { ...entry, since: at };
				missing.push(entry.file);
				return { ...entry, ...waiting(at) };
			}));
			return missing;
		},

		/** 输入框离开这个会话：还没出现的停止计时，切走期间不算等待时间。 */
		leave(sessionId) {
			const at = now();
			store(sessionId, entriesOf(sessionId).map((entry) => entry.seen || entry.since === null ? entry : { ...entry, waited: elapsed(entry, at), since: null }));
		},

		/** 当前为这个会话保留的文件（测试与调试用）。 */
		files(sessionId) {
			return entriesOf(sessionId).map((entry) => entry.file);
		}
	};
}
