// Pasting images into the composer on Firefox for Android.
//
// Firefox (GeckoView) exposes only image/png to web content, the Clipboard API's mandatory image type. Samsung
// screenshots are image/jpeg, so when one is pasted into the composer the browser's paste event carries an empty
// `clipboardData`: no files and no text. The composer's editor cancels that event (preventDefault), which also cancels
// Gecko's own default paste, so nothing is pasted. The + button is a file picker and works.
//
// Gecko's default paste can still insert the JPEG: it reads the raw image/jpeg flavor and puts an
// `<img src="data:image/jpeg;base64,...">` into the contenteditable. This page hold lets that default paste happen
// when the composer gets a paste event with no data at all, takes the inserted image out of the DOM before the editor
// reads it back, and hands it to the composer through its own file input, exactly as the + button does. Other
// browsers, and pastes that carry text or files, are left to the composer untouched.

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { pageHold } from "@earendil-works/pi-roam/v1/web";
import { useEffect } from "react";

/** The composer's editable field and the panel around it. */
const FIELD = "[data-message]";
const COMPOSER = "[data-composer]";
const PASTE_INPUT_TYPES = new Set(["insertFromPaste", "insertFromPasteAsQuotation"]);

/** The browser this workaround is for: Firefox on Android (Gecko, not a Chromium-based browser). */
function isFirefoxAndroid(): boolean {
	const ua = navigator.userAgent;
	return /\bAndroid\b/i.test(ua) && /\bGecko\//i.test(ua) && !/\bChrome\/|\bChromium\//i.test(ua);
}

/** The composer's editable field that `target` is in, or `undefined`. */
function composerFieldOf(target: EventTarget | null): HTMLElement | undefined {
	if (!(target instanceof Element)) return undefined;
	const field = target.closest<HTMLElement>(FIELD);
	if (field === null || field.closest(COMPOSER) === null || !field.isContentEditable) return undefined;
	return field;
}

/** Whether a paste's clipboard carries nothing the composer's own paste handler would take (no file, no text). */
function clipboardIsEmpty(data: DataTransfer | null): boolean {
	if (data === null) return true;
	if (data.files.length > 0) return false;
	try {
		return data.getData("text/plain") === "";
	} catch {
		return true;
	}
}

type Pending = { readonly field: HTMLElement; readonly timer: number };

/** Installs the listeners for the page's life; returns how to remove them. */
function installAndroidImagePaste(): () => void {
	const controller = new AbortController();
	const { signal } = controller;
	let pending: Pending | undefined;

	const clearPending = () => {
		if (pending === undefined) return;
		window.clearTimeout(pending.timer);
		pending = undefined;
	};

	const beginPending = (field: HTMLElement) => {
		const timer = window.setTimeout(() => {
			if (pending?.timer === timer) pending = undefined;
		}, 1000);
		pending = { field, timer };
	};

	const onPaste = (event: ClipboardEvent) => {
		if (!isFirefoxAndroid()) return;
		clearPending();
		if (event.defaultPrevented) return;
		const field = composerFieldOf(event.target);
		if (field === undefined || !clipboardIsEmpty(event.clipboardData)) return;
		beginPending(field);
		// Keep the composer's handler from cancelling Gecko's default paste, and do not cancel it ourselves: Gecko
		// still knows the raw flavor and inserts the image, which `onInput` then takes.
		event.stopPropagation();
	};

	const onBeforeInput = (event: InputEvent) => {
		if (!isFirefoxAndroid() || !PASTE_INPUT_TYPES.has(event.inputType)) return;
		if (pending !== undefined) {
			if (event.target !== pending.field) return;
		} else {
			// Some IMEs paste without a DOM paste event: let Gecko insert and `onInput` take the image then.
			const field = composerFieldOf(event.target);
			if (field === undefined) return;
			beginPending(field);
		}
		// Same reason as the paste event: the composer's beforeinput handler would cancel the insertion.
		event.stopPropagation();
	};

	const onInput = (event: InputEvent) => {
		if (!isFirefoxAndroid()) return;
		const field = composerFieldOf(event.target);
		if (field === undefined) return;
		const expected = pending !== undefined && pending.field === field;
		const images = pastedImages(field);
		if (images.length === 0) {
			if (expected) clearPending();
			return;
		}
		if (!expected && !PASTE_INPUT_TYPES.has(event.inputType)) return;
		// Take the images out before the composer's input handler reads the DOM as text, and keep it from doing so.
		event.stopPropagation();
		clearPending();
		const sources = takeImages(field, images);
		void Promise.all(sources.map(fileFromSource)).then((files) => {
			const list = files.filter((file): file is File => file !== undefined);
			if (list.length > 0) attachFiles(field, list);
		});
	};

	window.addEventListener("paste", onPaste, { capture: true, signal });
	window.addEventListener("beforeinput", onBeforeInput, { capture: true, signal });
	window.addEventListener("input", onInput, { capture: true, signal });
	return () => {
		clearPending();
		controller.abort();
	};
}

/** Images in `field` that a browser paste inserted: the composer itself never renders an `<img>` in the field. */
function pastedImages(field: HTMLElement): HTMLImageElement[] {
	return Array.from(field.querySelectorAll("img")).filter((img) => (img.currentSrc || img.src) !== "");
}

/** Removes the pasted images (and the wrappers Gecko made around them), puts the caret where they were, answers their
 * sources. */
function takeImages(field: HTMLElement, images: readonly HTMLImageElement[]): string[] {
	const sources = images.map((img) => img.currentSrc || img.src);
	const range = field.ownerDocument.createRange();
	range.setStartBefore(images[0]);
	range.collapse(true);
	for (const img of images) {
		let parent = img.parentElement;
		img.remove();
		while (parent !== null && parent !== field && parent.childNodes.length === 0 && !parent.hasAttribute("data-chip-id")) {
			const above = parent.parentElement;
			parent.remove();
			parent = above;
		}
	}
	const selection = window.getSelection();
	if (selection !== null) {
		try {
			selection.removeAllRanges();
			selection.addRange(range);
		} catch {
			// The field went away meanwhile; nothing to restore.
		}
	}
	return sources;
}

/** A pasted image's source (a data: URL Gecko made, or a blob: URL) as a file to attach. */
async function fileFromSource(source: string): Promise<File | undefined> {
	const blob = source.startsWith("data:") ? blobFromDataUrl(source) : await blobFromUrl(source);
	if (blob === undefined || !blob.type.startsWith("image/")) return undefined;
	const subtype = blob.type.slice("image/".length).split("+")[0];
	const extension = subtype === "jpeg" ? "jpg" : subtype || "png";
	const name = `pasted-image-${new Date().toISOString().replace(/\D/g, "").slice(0, 14)}.${extension}`;
	return new File([blob], name, { type: blob.type });
}

/** A data: URL decoded here: the page's CSP connect-src does not allow fetch() of data:. */
function blobFromDataUrl(source: string): Blob | undefined {
	const comma = source.indexOf(",");
	if (comma < 0) return undefined;
	const header = source.slice(5, comma);
	const mediaType = header.split(";")[0].trim();
	if (header.toLowerCase().endsWith(";base64")) {
		try {
			const binary = atob(source.slice(comma + 1).replace(/\s+/g, ""));
			const bytes = new Uint8Array(binary.length);
			for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
			return new Blob([bytes], { type: mediaType });
		} catch {
			return undefined;
		}
	}
	try {
		return new Blob([decodeURIComponent(source.slice(comma + 1))], { type: mediaType });
	} catch {
		return undefined;
	}
}

async function blobFromUrl(source: string): Promise<Blob | undefined> {
	try {
		const response = await fetch(source);
		return await response.blob();
	} catch {
		return undefined;
	}
}

/** Hands files to the composer's own attach part through the hidden input the + button opens. */
function attachFiles(field: HTMLElement, files: readonly File[]): void {
	const composer = field.closest(COMPOSER);
	const input = composer?.querySelector<HTMLInputElement>('input[type="file"]');
	if (input === null || input === undefined) return;
	const transfer = new DataTransfer();
	for (const file of files) transfer.items.add(file);
	input.files = transfer.files;
	input.dispatchEvent(new Event("change", { bubbles: true }));
}

/** The page hold: installs while the page lives. */
function AndroidPasteHold() {
	useEffect(() => installAndroidImagePaste(), []);
	return null;
}

export default defineFacet((_host, self) => pageHold(self, AndroidPasteHold));
