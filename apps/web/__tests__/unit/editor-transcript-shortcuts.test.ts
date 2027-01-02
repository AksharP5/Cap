// @vitest-environment jsdom

import type { Video } from "@cap/web-domain";
import { act, createElement, type ReactNode, type Ref } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as timelineDrafts from "@/lib/video-edit-drafts";
import {
	createTimelineState,
	getTimelineKeepRanges,
	splitTimelineAt,
} from "@/lib/video-edits";

const mocks = vi.hoisted(() => ({
	getEditTranscript: vi.fn(),
}));

vi.mock("next/navigation", () => ({
	useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock("@/actions/videos/save-edits", () => ({
	saveVideoEdits: vi.fn(),
	restoreVideoToOriginal: vi.fn(),
}));
vi.mock("@/actions/videos/get-edit-transcript", () => ({
	getEditTranscript: mocks.getEditTranscript,
	requestEditTranscript: vi.fn(),
}));
vi.mock("@/app/s/[videoId]/edit/use-active-transcript-word-index", () => ({
	useActiveTranscriptWordIndex: () => -1,
}));
vi.mock("@virtual-grid/react", () => ({
	useVirtualizer: ({ count }: { count: number }) => ({
		getTotalSize: () => count * 100,
		getVirtualItems: () =>
			Array.from({ length: count }, (_, index) => ({
				index,
				key: index,
				start: index * 100,
			})),
		measureElement: vi.fn(),
		scrollToIndex: vi.fn(),
	}),
}));
vi.mock("@cap/ui", () => ({
	Button: ({
		children,
		onClick,
		disabled,
	}: {
		children?: ReactNode;
		onClick?: () => void;
		disabled?: boolean;
	}) =>
		createElement("button", { type: "button", onClick, disabled }, children),
	Dialog: () => null,
	DialogContent: () => null,
	DialogDescription: () => null,
	DialogFooter: () => null,
	DialogHeader: () => null,
	DialogTitle: () => null,
}));
vi.mock("@/app/s/[videoId]/_components/CapVideoPlayer", () => ({
	CapVideoPlayer: ({ videoRef }: { videoRef: Ref<HTMLVideoElement> }) =>
		createElement("video", { ref: videoRef }),
}));
vi.mock("@/app/s/[videoId]/_components/VideoDownloadMenu", () => ({
	VideoDownloadMenu: () => null,
}));

import { EditVideoClient } from "@/app/s/[videoId]/edit/EditVideoClient";

const videoId = "video-1" as Video.VideoId;
const transcript = {
	version: 3 as const,
	speechModelUsed: "fixture",
	durationMs: 10_000,
	languageCode: "en",
	words: [
		{
			id: "word-0",
			text: "Hello",
			startMs: 500,
			endMs: 900,
			confidence: 1,
			speaker: null,
			channel: null,
		},
		{
			id: "word-1",
			text: "filler",
			startMs: 2_800,
			endMs: 3_500,
			confidence: 1,
			speaker: null,
			channel: null,
		},
		{
			id: "word-2",
			text: "world",
			startMs: 6_000,
			endMs: 6_500,
			confidence: 1,
			speaker: null,
			channel: null,
		},
	],
};

let root: Root;
let container: HTMLDivElement;
let storage: timelineDrafts.TimelineDraftStorage;

function readSavedKeepRanges() {
	const draft = timelineDrafts.readTimelineDraft(
		storage,
		timelineDrafts.getTimelineDraftKey(videoId),
		10,
	);
	return draft ? getTimelineKeepRanges(draft) : null;
}

async function mountEditor() {
	const splitState = splitTimelineAt(createTimelineState(10), 5);
	timelineDrafts.writeTimelineDraft(
		storage,
		timelineDrafts.getTimelineDraftKey(videoId),
		10,
		splitState,
	);
	await act(async () => {
		root.render(
			createElement(EditVideoClient, {
				video: {
					id: videoId,
					name: "Recording",
					ownerId: "owner-1",
					duration: 10,
					width: 1920,
					height: 1080,
					transcriptionStatus: "COMPLETE",
				},
				hasExistingEdits: false,
			}),
		);
	});
	expect(container.querySelector('[data-word-index="1"]')).not.toBeNull();
}

async function selectMiddleWord() {
	const wordButton = container.querySelector<HTMLButtonElement>(
		'[data-word-index="1"]',
	);
	if (!wordButton) throw new Error("Word button missing");
	await act(async () => {
		wordButton.dispatchEvent(
			new MouseEvent("pointerdown", { bubbles: true, button: 0 }),
		);
	});
	expect(container.textContent).toContain("Delete 1 word");
	return wordButton;
}

beforeEach(() => {
	vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
	vi.stubGlobal(
		"ResizeObserver",
		class {
			observe() {}
			disconnect() {}
		},
	);
	vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
		callback(0);
		return 1;
	});
	vi.stubGlobal("cancelAnimationFrame", () => {});
	HTMLElement.prototype.scrollIntoView = vi.fn();
	mocks.getEditTranscript.mockResolvedValue({ status: "ready", transcript });

	const values = new Map<string, string>();
	storage = {
		getItem: (key) => values.get(key) ?? null,
		setItem: (key, value) => {
			values.set(key, value);
		},
		removeItem: (key) => {
			values.delete(key);
		},
	};
	vi.spyOn(timelineDrafts, "getTimelineDraftStorage").mockReturnValue(storage);

	container = document.createElement("div");
	document.body.append(container);
	root = createRoot(container);
});

afterEach(async () => {
	await act(async () => root.unmount());
	container.remove();
	document.body.innerHTML = "";
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe("EditVideoClient and TranscriptSidebar keyboard integration", () => {
	it("cuts only the selected word when Backspace is held down", async () => {
		await mountEditor();
		const wordButton = await selectMiddleWord();
		wordButton.focus();

		await act(async () => {
			wordButton.dispatchEvent(
				new KeyboardEvent("keydown", {
					bubbles: true,
					cancelable: true,
					key: "Backspace",
					repeat: false,
				}),
			);
			wordButton.dispatchEvent(
				new KeyboardEvent("keydown", {
					bubbles: true,
					cancelable: true,
					key: "Backspace",
					repeat: true,
				}),
			);
			wordButton.dispatchEvent(
				new KeyboardEvent("keydown", {
					bubbles: true,
					cancelable: true,
					key: "Backspace",
					repeat: true,
				}),
			);
		});

		const ranges = readSavedKeepRanges();
		expect(ranges).toHaveLength(2);
		expect(ranges?.[0]?.start).toBe(0);
		expect(ranges?.[0]?.end).toBeCloseTo(2.72, 1);
		expect(ranges?.[1]?.start).toBeCloseTo(3.58, 1);
		expect(ranges?.[1]?.end).toBe(10);
	});

	it("clears transcript selection on timeline pointerdown so Delete deletes the timeline clip", async () => {
		await mountEditor();
		await selectMiddleWord();

		const timeline = container.querySelector<HTMLDivElement>(
			"div.group.relative.h-16",
		);
		if (!timeline) throw new Error("Timeline element missing");
		vi.spyOn(timeline, "getBoundingClientRect").mockReturnValue({
			left: 0,
			right: 1000,
			width: 1000,
			top: 0,
			bottom: 64,
			height: 64,
			x: 0,
			y: 0,
			toJSON: () => ({}),
		});

		await act(async () => {
			timeline.dispatchEvent(
				new MouseEvent("pointerdown", {
					bubbles: true,
					button: 2,
					clientX: 200,
				}),
			);
		});
		expect(container.textContent).toContain("Delete 1 word");

		await act(async () => {
			timeline.dispatchEvent(
				new MouseEvent("pointerdown", {
					bubbles: true,
					button: 0,
					clientX: 200,
				}),
			);
			window.dispatchEvent(new MouseEvent("pointerup", { bubbles: true }));
		});
		expect(container.textContent).not.toContain("Delete 1 word");

		await act(async () => {
			document.body.dispatchEvent(
				new KeyboardEvent("keydown", {
					bubbles: true,
					cancelable: true,
					key: "Delete",
				}),
			);
		});

		expect(readSavedKeepRanges()).toEqual([{ start: 5, end: 10 }]);
	});

	it("clears transcript selection when dragging a trim handle so Delete deletes the timeline clip", async () => {
		await mountEditor();
		await selectMiddleWord();

		const trimHandle = container.querySelector<HTMLElement>(
			"[data-trim-handle]:not([aria-label='Remove cut'])",
		);
		if (!trimHandle) throw new Error("Trim handle missing");

		await act(async () => {
			trimHandle.dispatchEvent(
				new MouseEvent("pointerdown", { bubbles: true, button: 0 }),
			);
			window.dispatchEvent(new MouseEvent("pointerup", { bubbles: true }));
		});
		expect(container.textContent).not.toContain("Delete 1 word");

		await act(async () => {
			document.body.dispatchEvent(
				new KeyboardEvent("keydown", {
					bubbles: true,
					cancelable: true,
					key: "Delete",
				}),
			);
		});
		expect(readSavedKeepRanges()).toEqual([{ start: 5, end: 10 }]);
	});

	it("clears transcript selection when clicking Remove cut so Delete does not cut transcript words", async () => {
		await mountEditor();
		await selectMiddleWord();

		const removeCut = container.querySelector<HTMLButtonElement>(
			'[aria-label="Remove cut"]',
		);
		if (!removeCut) throw new Error("Remove cut button missing");

		await act(async () => {
			removeCut.dispatchEvent(
				new MouseEvent("pointerdown", { bubbles: true, button: 0 }),
			);
			removeCut.click();
		});
		expect(container.textContent).not.toContain("Delete 1 word");

		await act(async () => {
			document.body.dispatchEvent(
				new KeyboardEvent("keydown", {
					bubbles: true,
					cancelable: true,
					key: "Delete",
				}),
			);
		});
		expect(readSavedKeepRanges()).toBeNull();
	});
});
