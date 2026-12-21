---
description: Install Nidium once, then open a demo from its folder
---

# Set up Nidium

## 1. Install the runtime once

[Build Nidium from source](../misc/building.md) with the release preset. Use the full frontend build to open NML files. Windows x64 and macOS on Apple silicon are supported. The Linux port is experimental. The setup commands in this section run at the **checkout root**. They are separate from demo installers.

### Windows · Command Prompt

Check your build and current settings with Node.js 20 or later.

```bat
node tools\windows\register.cjs --check
```

To add this build to your user PATH and register the NML extension for your account, run the following command explicitly.

```bat
node tools\windows\register.cjs --enable
```

Sign out and back in, then open a new Command Prompt and run `where nidium`. If another app owns the extension, use **Open with** in Explorer to select Nidium. The helper leaves conflicting associations alone. To undo the helper's changes from the same checkout, use `node tools\windows\register.cjs --remove`.

For a temporary command in the current terminal only, use `set "PATH=%CD%\bin;%PATH%"` at the checkout root. This leaves Explorer unchanged.

### macOS · Terminal

```sh
export PATH="$PWD/bin/nidium.app/Contents/MacOS:$PWD/bin:$PATH"
command -v nidium
```

This applies to the current shell. For future sessions, add the same two build directories to your shell's PATH using the location of your checkout. In Finder, select an NML file, choose **Get Info → Open with → Nidium** and then **Change All**.

### Linux · Terminal

```sh
export PATH="$PWD/bin:$PATH"
command -v nidium
```

For double-click support, make sure your desktop session can also find `nidium` on PATH. The following optional commands register the MIME type and desktop entry for the current user on desktops with xdg-utils.

```sh
xdg-mime install --mode user --novendor resources/linux/x-application-nidium.xml
xdg-desktop-menu install --mode user --novendor resources/linux/nidium.desktop
xdg-mime default nidium.desktop application/nidium
```

## 2. Install demo dependencies

Open the folder containing the demo's NML file. Most demos need nothing else. When a README lists an installer, use `install.bat` in Windows Command Prompt or `sh install.sh` on macOS and Linux. Each installer stores files within its demo. Starting the app never runs the installer.

A demo started without its files says so in its window, with the command to run: a panel when it can show nothing without them, a card at the bottom of the window (which goes after 20 seconds, or when clicked) when it runs in a plainer form. Clicking either copies the command.

An application gets the same notice for its own downloads with the `AssetNotice` module:

```js
const AssetNotice = require("AssetNotice");

// true when every file is there; otherwise the notice is shown and the console says what is missing
const ready = AssetNotice.check({
    name: "My app",
    // a path, or the places where the same file can be (one is enough)
    files: ["assets/sky.hdr", ["assets/car", "../shared/car"]],
    required: true,                                  // nothing to show without them: a panel over the window
    detail: "Plain skies stand for the real ones."   // one line, for a notice that isn't required
});
```

`folder` names where `install.bat` and `install.sh` are (the folder of the application by default), `timeout` how many seconds an optional notice stays (20; 0 keeps it). `AssetNotice.missing(files)` only lists what isn't there, `AssetNotice.show({ name, missing })` shows the notice for a list the application made itself, `AssetNotice.command({ folder })` is the line to run on this platform (what the notice shows and a click copies), and `AssetNotice.close()` removes it.

## 3. Run a demo

**Double-click `index.nml`** or open a terminal in its folder. The same command works on all three platforms.

```sh
nidium index.nml
```

Use the actual filename for single-file examples such as `hello.nml`. Put flags after the filename. These examples enable live reload and open the native inspector, respectively.

```sh
nidium index.nml --dev
nidium index.nml --inspect=nidium
```

For headless scripts, use `nidium-server server.js` from the script folder. See [Hello world](hello-world.md) and the [demo catalog](../../../../demos/README.md).
