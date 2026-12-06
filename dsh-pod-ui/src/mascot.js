export const MASCOT_PORTRAITS = Object.freeze({
	idle: "xingling-heart",
	thinking: "xingling-ponder",
	eat: "xingling-eat",
	happy: "xingling-cheer",
	angry: "xingling-angry",
	shy: "xingling-shy",
	surprise: "xingling-surprise",
	error: "xingling-dizzy",
	sleep: "xingling-sleep"
});

export const MASCOT_POSE_MS = Object.freeze({ eat: 1300, happy: 1500, angry: 2800, shy: 2200, surprise: 1100, error: 4900 });
export const MASCOT_SLEEP_MS = 28000;
const CLICK_POSES = ["shy", "happy", "angry"];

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
