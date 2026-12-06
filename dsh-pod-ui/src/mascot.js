export const MASCOT_FRAME_ASPECT = 136 / 200;
export const MASCOT_SPRITES = Object.freeze({
	idle: { frames: 6, ms: 1800 },
	waiting: { frames: 6, ms: 1200 },
	running: { frames: 6, ms: 780 },
	review: { frames: 6, ms: 1200 },
	jumping: { frames: 5, ms: 750 },
	waving: { frames: 4, ms: 800 },
	failed: { frames: 8, ms: 1440 }
});
export const MASCOT_SPRITE_FOR_POSE = Object.freeze({
	idle: "idle",
	thinking: "waiting",
	eat: "running",
	happy: "review",
	angry: "jumping",
	shy: "waving",
	surprise: "waving",
	error: "failed",
	sleep: "idle"
});

export const MASCOT_POSE_MS = Object.freeze({ eat: 1300, happy: 1500, angry: 2800, shy: 2200, surprise: 1100, error: 4900 });
export const MASCOT_SLEEP_MS = 28000;
const CLICK_POSES = ["shy", "angry"];

export function mascotPoseForStatus(status) {
	return status === "dispatch" ? "eat" : status;
}

export function initialMascot(status) {
	return { status, pose: mascotPoseForStatus(status), clicks: 0, lastClick: -Infinity };
}

export function mascotTransition(view, action) {
	const { status, pose } = view;
	switch (action.type) {
		case "status": {
			const next = action.status;
			if (next === status) return view;
			const nextPose = pose === "error" ? pose
				: next === "idle" ? "happy"
					: next === "dispatch" || status === "idle" || pose === "eat" ? "eat" : "thinking";
			return { ...initialMascot(next), pose: nextPose };
		}
		case "error":
			return { ...view, pose: "error" };
		case "timeout":
			return pose === action.pose ? { ...view, pose: status === "dispatch" ? "thinking" : status } : view;
		case "sleep":
			return pose === "idle" ? { ...view, pose: "sleep" } : view;
		case "activity":
			return pose === "sleep" ? { ...initialMascot(status), pose: "surprise" } : view;
		case "click": {
			if (pose === "sleep") return mascotTransition(view, { type: "activity" });
			if (status !== "idle" || pose === "error" || pose === "surprise") return view;
			const clicks = action.now - view.lastClick > 3000 ? 0 : view.clicks;
			return { ...view, pose: CLICK_POSES[clicks], clicks: (clicks + 1) % CLICK_POSES.length, lastClick: action.now };
		}
		default:
			return view;
	}
}
