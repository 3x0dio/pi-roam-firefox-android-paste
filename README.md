# Android image paste

Pasting images into the Pi Roam composer on Firefox for Android.

## Why this exists

Firefox for Android exposes only `image/png` clipboard images to web pages, while Samsung screenshots are JPEG. Pasting
a screenshot therefore delivers an empty paste event to the page, Pi Roam's composer cancels the browser's default
paste, and nothing is attached. The `+` button works because it is a file picker.

Upstream bug: https://bugzilla.mozilla.org/show_bug.cgi?id=1942977

## What it does

On Firefox for Android only, when the composer gets a paste event with no files and no text, this plugin lets Gecko's
own paste run, takes the `<img src="data:image/jpeg;base64,...">` it inserts into the contenteditable field, turns it
back into a file, and hands it to the composer through its normal attach input (the same path the `+` button uses).
Text pastes, file pastes and other browsers are untouched.

## Install

In Pi Roam, open **Plugins → Add plugin** and enter:

```text
git:github.com/3x0dio/pi-roam-firefox-android-paste
```

Or from a terminal:

```sh
pi-roam plugin install git:github.com/3x0dio/pi-roam-firefox-android-paste --yes
```

Then reload Pi Roam in Firefox on Android and tap the Screenshot chip in the keyboard clipboard again.

## Develop

```sh
npm install --ignore-scripts
npm run format
npm run check
```
