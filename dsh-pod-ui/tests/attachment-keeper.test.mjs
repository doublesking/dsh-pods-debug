import test from "node:test";
import assert from "node:assert/strict";

import { createAttachmentKeeper, isImageFile } from "../src/attachment-keeper.js";

const file = (name, type = "application/pdf") => new File(["x"], name, { type });
const rail = (names = [], images = []) => ({ names, images });
const names = (files) => files.map((f) => f.name);

function clock() {
	let t = 0;
	return { now: () => t, advance: (ms) => { t += ms; } };
}

test("files lost on a session switch come back on return", () => {
	const keeper = createAttachmentKeeper();
	const a = file("a.pdf"), b = file("b.pdf");
	keeper.intake("pod", [a, b]);
	keeper.reconcile("pod", rail(["a.pdf", "b.pdf"]));
	assert.deepEqual(names(keeper.restorePlan("pod", rail())), ["a.pdf", "b.pdf"]);
});

test("nothing is re-added when the rail still shows every file", () => {
	const keeper = createAttachmentKeeper();
	keeper.intake("pod", [file("a.pdf")]);
	keeper.reconcile("pod", rail(["a.pdf"]));
	assert.deepEqual(keeper.restorePlan("pod", rail(["a.pdf"])), []);
});

test("only the missing files are re-added when part of the draft survived", () => {
	const keeper = createAttachmentKeeper();
	keeper.intake("pod", [file("a.pdf"), file("b.pdf")]);
	keeper.reconcile("pod", rail(["a.pdf", "b.pdf"]));
	assert.deepEqual(names(keeper.restorePlan("pod", rail(["b.pdf"]))), ["a.pdf"]);
});

test("a file the user removed is not restored", () => {
	const keeper = createAttachmentKeeper();
	keeper.intake("pod", [file("a.pdf"), file("b.pdf")]);
	keeper.reconcile("pod", rail(["a.pdf", "b.pdf"]));
	keeper.reconcile("pod", rail(["b.pdf"]));
	assert.deepEqual(names(keeper.restorePlan("pod", rail())), ["b.pdf"]);
});

test("sent files are forgotten once the rail empties", () => {
	const keeper = createAttachmentKeeper();
	keeper.intake("pod", [file("a.pdf")]);
	keeper.reconcile("pod", rail(["a.pdf"]));
	keeper.reconcile("pod", rail());
	assert.deepEqual(keeper.restorePlan("pod", rail()), []);
	assert.deepEqual(keeper.files("pod"), []);
});

test("a just-added file is kept until it shows up, and dropped if dsh never shows it", () => {
	const c = clock();
	const keeper = createAttachmentKeeper({ now: c.now, pendingMs: 1000 });
	keeper.intake("pod", [file("a.pdf")]);
	keeper.reconcile("pod", rail());
	assert.deepEqual(names(keeper.files("pod")), ["a.pdf"]);
	c.advance(1500);
	keeper.reconcile("pod", rail());
	assert.deepEqual(keeper.files("pod"), []);
});

test("same-named files are matched one to one", () => {
	const keeper = createAttachmentKeeper();
	keeper.intake("pod", [file("a.pdf"), file("a.pdf")]);
	keeper.reconcile("pod", rail(["a.pdf", "a.pdf"]));
	keeper.reconcile("pod", rail(["a.pdf"]));
	assert.equal(keeper.restorePlan("pod", rail()).length, 1);
});

test("images are matched by byte size, files by name", () => {
	const keeper = createAttachmentKeeper();
	const img = file("shot.png", "image/png");
	keeper.intake("pod", [img, file("a.pdf")]);
	keeper.reconcile("pod", rail(["a.pdf"], [img.size]));
	assert.deepEqual(keeper.restorePlan("pod", rail(["a.pdf"], [])), [img]);
	assert.equal(isImageFile(img), true);
	assert.equal(isImageFile(file("a.pdf")), false);
});

test("removing the first of two images keeps the second, not the first", () => {
	const keeper = createAttachmentKeeper();
	const first = new File(["x"], "image.png", { type: "image/png" });
	const second = new File(["yy"], "image.png", { type: "image/png" });
	keeper.intake("pod", [first, second]);
	keeper.reconcile("pod", rail([], [first.size, second.size]));
	keeper.reconcile("pod", rail([], [second.size]));
	assert.deepEqual(keeper.restorePlan("pod", rail()), [second]);
});

test("sessions are kept apart", () => {
	const keeper = createAttachmentKeeper();
	keeper.intake("pod", [file("a.pdf")]);
	keeper.intake("inbox", [file("b.pdf")]);
	keeper.reconcile("pod", rail(["a.pdf"]));
	keeper.reconcile("inbox", rail(["b.pdf"]));
	keeper.reconcile("inbox", rail());
	assert.deepEqual(names(keeper.restorePlan("pod", rail())), ["a.pdf"]);
	assert.deepEqual(keeper.restorePlan("inbox", rail()), []);
});

test("re-added files wait to reappear instead of being dropped right away", () => {
	const keeper = createAttachmentKeeper();
	keeper.intake("pod", [file("a.pdf")]);
	keeper.reconcile("pod", rail(["a.pdf"]));
	keeper.restorePlan("pod", rail());
	keeper.reconcile("pod", rail());
	assert.deepEqual(names(keeper.files("pod")), ["a.pdf"]);
});

test("time spent away does not count toward the wait for a just-added file", () => {
	const c = clock();
	const keeper = createAttachmentKeeper({ now: c.now, pendingMs: 1000 });
	keeper.intake("pod", [file("a.pdf")]);
	c.advance(200);
	keeper.leave("pod");
	c.advance(60000);
	assert.deepEqual(names(keeper.restorePlan("pod", rail())), ["a.pdf"]);
});

test("a file that waited out its time while the session was open is not retried after leaving", () => {
	const c = clock();
	const keeper = createAttachmentKeeper({ now: c.now, pendingMs: 1000 });
	keeper.intake("pod", [file("rejected.exe")]);
	c.advance(1500);
	keeper.leave("pod");
	c.advance(60000);
	assert.deepEqual(keeper.restorePlan("pod", rail()), []);
});

test("a file dsh never showed is not retried on return once it has expired", () => {
	const c = clock();
	const keeper = createAttachmentKeeper({ now: c.now, pendingMs: 1000 });
	keeper.intake("pod", [file("rejected.exe")]);
	c.advance(1500);
	assert.deepEqual(keeper.restorePlan("pod", rail()), []);
	assert.deepEqual(keeper.files("pod"), []);
});
