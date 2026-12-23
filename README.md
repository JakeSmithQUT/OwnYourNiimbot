# OwnYourNiimbot

![Made with love in Australia](docs/images/made-in-australia.svg)

A free desktop app to design and print labels on NIIMBOT label printers. It runs on Windows, macOS and Linux, and connects to the printer over Bluetooth or a USB cable. No account, no cloud and no internet connection are needed.

[![The demo video. The design view shows a coffee label with a cup symbol, the title Morning Blend in a script font, a small-caps line and a rounded border. A Watch the demo (4 min) button is at the lower right.](docs/images/demo-video.webp)](https://ownyourniimbot.com/assets/video/ownyourniimbot-demo.mp4)

The [demo video](https://ownyourniimbot.com/#demo) (4 minutes, no sound) shows a coffee label with bundled fonts, an asset tag with data from an Excel file, printing, the Printer page and the settings.

![The design view with three labels open in tabs and a 50 × 30 mm server label with a hostname, IP addresses, a serial number and a QR code in the active tab. The insert tools and symbols are on the left. The roll, the label size and the label type are on the right.](docs/images/editor.png)

## Features

| Feature | Description |
|---|---|
| Label editor | Text, barcodes, QR codes, Data Matrix, PDF417, Aztec, images, PDF pages, shapes, lines, tables and 571 symbols. Right-click an element to replace it with a different type. Double-click an image to put a new picture in its place. |
| PDF files | Print a page of a PDF, for example a shipping label from an online shop or a courier. Text and barcodes print solid black and grey areas are shaded. Crop the page, move it and change the page in the editor. |
| Tabs | Several labels open at the same time, each in its own tab with its own undo steps, zoom and data. **Save all** saves every label that has changes. The open tabs come back after a restart or an update. |
| Template library | 570 ready-made designs for IT, cables, the kitchen, retail, shipping, the workshop, school, events, holidays and more, filtered to the printer and the roll that you use. |
| Batch printing | One label for each row of an Excel, CSV or TSV file, or of a table that you paste. |
| Serial numbers and dates | Numbers that count up on each label. Dates in 17 formats or your own, with the time and a time zone, that update when the label prints or show a date from the calendar. Best-before and expiry dates that the app calculates. |
| Automatic label size | The app reads the roll in the printer and gives a new label the same size. |
| Print area | The editor shades the parts of the label that do not print, such as parts the print head cannot reach or the clear film of a wrap label, and can fit the design inside. |
| Exact preview | The print preview shows the dots that the printer receives. |
| Photos and logos | Conversion to black and white with dithering, threshold, brightness and contrast. |
| Saved labels and print history | Labels saved on your computer, label files to share, and a list of your prints to print again. |
| Move to another computer | **Export data** and **Import data** move your labels, print history and settings in one file. |
| Printer status and settings | Battery, roll, labels left on genuine rolls, power-off time, sounds and calibration. |
| 22 languages | The app starts in the language of your system. The globe button at the bottom of the side bar changes it. |
| AI assistants | An optional local MCP server lets AI assistants such as Claude, Mistral Vibe, GLM, Gemini and Codex make, preview and print labels. |
| Automatic updates | A progress window on Windows and Linux, and a link to the new release on macOS. |

![A 100 × 150 mm shipping label made from a PDF page, selected in the design view. The properties panel on the right shows the PDF file, the Crop and Replace PDF buttons, the scale and the Automatic black and white mode.](docs/images/pdf.png)

| Template library | Batch printing from a spreadsheet |
|---|---|
| ![The template library with label designs for different roll sizes.](docs/images/templates.png) | ![The Data page with a table of names, rooms and asset numbers.](docs/images/data.png) |

![The side bar, the Insert panel and the symbols in English, German and Simplified Chinese, side by side.](docs/images/languages.png)

## Planned features

- [NiimBlue-Node](https://github.com/MultiMote/niimblue-node) connection and integration

## Supported printers

The app works with 69 NIIMBOT (Nimmbot) models, including the D11, D110, D101, H1S, B18, B21, B1, B3S, B31, B32, K3, M2 and M3 series. [docs/supported-printers.md](docs/supported-printers.md) lists each model with its resolution, print width and label types.

## Install

Download the file for your computer from the [Releases](https://github.com/JakeSmithQUT/OwnYourNiimbot/releases) page.

| System | File |
|---|---|
| Windows 10 and 11 (x64 or Arm) | `OwnYourNiimbot-<version>-windows-<arch>-setup.exe` |
| Windows, no installation | `OwnYourNiimbot-<version>-windows-x64-portable.exe` |
| macOS (Apple silicon or Intel) | `OwnYourNiimbot-<version>-macos-<arch>.dmg` |
| Linux (x64 or Arm64) | `OwnYourNiimbot-<version>-linux-<arch>.AppImage` or `.deb` |

The app is not code signed, so the system warns you the first time that you open it. Download it only from the Releases page of this repository. `SHA256SUMS.txt` on each release has the checksums.

| System | First start |
|---|---|
| Windows | Start the installer. If SmartScreen shows "Windows protected your PC", click **More info**, then **Run anyway**. The installer has no questions: it installs the app for your user, adds shortcuts and opens the app. |
| macOS | Drag the app to Applications, then right-click it and click **Open**. Allow Bluetooth access when it asks. If macOS says that the app is damaged, run `xattr -dr com.apple.quarantine /Applications/OwnYourNiimbot.app` in Terminal. |
| Linux | Run `chmod +x OwnYourNiimbot-*.AppImage` and start the AppImage, or install the .deb package. Bluetooth needs BlueZ 5.41 or later. For a USB cable, add your user to the `dialout` group (`uucp` on Arch) with `sudo usermod -aG dialout $USER`, then log out and in again. |

## Connect a printer

1. Turn on the printer. Close the phone app first: the printer accepts one connection at a time.
2. Click **Connect printer** at the top of the window.
3. Click **Bluetooth** and select the printer (its name starts with the model, for example `D110-`), or click **USB cable or serial port** and select its port.

The printer does not need to be paired in the system settings. The app remembers the last printer, so the label size and print area stay correct after a restart.

## Design and print a label

1. Click **New label** at the top of the **Design** page or on the **Labels** page, or press Ctrl+N. The app asks for the name, size and type of the label. Or start from a design on the **Templates** page.
2. Add elements from the **Insert** panel on the left. Select an element to change it in the panel on the right.
3. Click **Print**, check the preview, set the copies and the density, and click **Print**.

Press Ctrl+S to save the label. To rename the label, click its name next to the pencil at the top of the window. To keep a saved label and make a new one from it, change the name and save.

### Tabs

Each label opens in its own tab above the design area, so you can work on several labels at the same time. Each tab shows the name and the size of its label, a dot when the label has changes that are not saved, and a close button. A saved label that is already open shows its tab. Each tab has its own undo steps, zoom and data. **Save all** saves every open label that has changes.

**Print** prints the label of the active tab. When more than one label is open, choose another label in **Label to print** in the print dialog.

| Key | Action |
|---|---|
| Ctrl+Tab, Ctrl+Shift+Tab | Next tab, previous tab (also Ctrl+Page Down and Ctrl+Page Up) |
| Ctrl+1 to Ctrl+8, Ctrl+9 | Go to that tab, go to the last tab |
| Ctrl+W | Close the tab. A label with changes that are not saved asks first. |
| Ctrl+Shift+T | Open the last closed tab again, with its changes |
| Ctrl+Shift+W | Close the window |

Right-click a tab to duplicate it ("Shelf - Copy", then "Shelf - Copy (2)") or save it. The same menu closes the tab, the other tabs, the tabs to its left or right, the saved tabs or all tabs. Drag a tab to move it, and click it with the middle mouse button to close it. The open tabs, also with changes that are not saved, open again when the app starts and after an update. On macOS, use Cmd instead of Ctrl for W, T and the numbers, and Cmd+Shift+] and Cmd+Shift+[ to change the tab.

Press Ctrl+0 to fit the whole label to the design area. While you edit a text, the usual text keys work:

| Key | Action |
|---|---|
| Ctrl+B, Ctrl+I, Ctrl+U | Bold, italic and underline of the selected words |
| Ctrl+Z, Ctrl+Y | Undo and redo |
| Ctrl+A, Ctrl+C, Ctrl+X, Ctrl+V | Select all, copy, cut and paste |
| Home, End | Go to the start or the end of the line |
| Ctrl with the arrow keys | Move by word |

On macOS, use Cmd instead of Ctrl, and Option with the arrow keys to move by word.

### Dates

Click **Date** in the Insert panel. The date shows as DD/MM/YYYY. Select a different format in the right panel, for example `YYYY-MM-DD`, `MM/DD/YYYY`, `3 December 2026` or a format with the time.

- **Custom…** lets you type your own format. `YYYY` is the year, `MM` the month, `MMM` or `MMMM` the month name, `DD` the day, `dddd` the weekday, `HH` and `mm` the time, `ss` the seconds, and `hh` with `A` the 12-hour time. Put words in square brackets so that their letters print as written: `[Packed] DD/MM`.
- **Update on print** is on by default. The label gets the date and time when it prints, so you cannot type in the element. **Add days** makes a best-before or expiry date, and **Time zone** prints the time of a different place. It starts with the time zone of your computer.
- Clear **Update on print** to choose a date in the calendar, or to type the text. The lists at the top of the calendar change the month and the year, and **Today** goes back to today.

### Templates

The **Templates** page shows each design in the sizes that suit it. The list at the top shows the sizes that match the loaded roll, the NIIMBOT rolls for your printer, or every size. Click a size to open the design, then change the text.

The **Decorative** filter shows the designs that use the included fonts and ornaments. The **Festive** filter shows the designs for Christmas and Chinese New Year, in a group for each holiday.

Some templates count up on each label (asset tags, cable markers, raffle tickets) or calculate a date (use-by, next test). The templates use 19 included fonts, so labels look the same on every computer.

### PDF files

1. Click **PDF** in the **Insert** panel and select a PDF file. For a PDF with more than one page, choose the page.
2. A page that fits on the label keeps its size, so that its barcodes print at the size they were made for. A larger page shrinks to fit the label.
3. To show only a part of the page, double-click the PDF element or click **Crop** in the right panel. Drag the blue edges to crop and drag the page to move it in the element. Hold Ctrl (Cmd on macOS) and drag to move the whole element. **Crop to content** removes the white margins. Press Enter to finish or Esc to cancel.

The right panel changes the page, the scale and the black and white mode. **Automatic** prints text, lines and barcodes of any colour solid and shades large grey areas. **Replace PDF…** puts another PDF in the same place with the same crop, scale and position. The app draws the page again at the printer resolution for each print and at each zoom, so text stays sharp. Label files keep the PDF, so a saved label prints the same later.

### Print area

On some printers the print head is narrower than the roll. For example, the H1S prints 12 mm across a 15 mm roll. The editor shades the parts that do not print. If an element goes outside the print area, the right panel shows a warning: click **Fit into the print area** to move and shrink the design to fit.

Some labels have a part that does not take print, such as the clear film of a self-laminating wrap label. Known rolls set it by themselves. For any other label, tick **Modify non-printable area** in the Label panel and enter the size of each edge in mm. **Save for** makes those edges the default for new labels of that size, and **Reset** goes back to the default.

To design a label turned by 90°, tick **Turn the design 90°** in the Label panel. The label shows turned on screen and the print turns it back, so it prints the same way round. For example, on a wrap label the white part shows at the top, and text reads along the cable. A new label takes the setting of the last label.

## Batch printing from a spreadsheet

Print one label for each row of a spreadsheet, for example name badges, asset tags or server labels.

**1. Prepare the data.** The first row holds the column names. For example, `staff.csv`:

| Name | Room | Asset |
|---|---|---|
| Ana Silva | 2.14 | A-1001 |
| Ben Okafor | 2.16 | A-1002 |
| Chloé Martin | 3.02 | A-1003 |

**2. Load it.** On the **Data** page, click **Open Excel or CSV file** and select the file (.xlsx, .csv or .tsv). Or copy the cells in Excel or Google Sheets and click **Paste table**. The page shows the rows, and a field button for each column, for example `{{Name}}`.

**3. Put the fields on the label.** In the design view, select a text, barcode or QR code element. In the right panel, pick a column in **Insert a data field**. The field shows as `{{Name}}` and you can mix it with normal text, for example `Room {{Room}}`. Put `{{Asset}}` in a barcode to encode the asset number.

**4. Print.** Click **Print**. Under **Data rows**, set **From** and **To** to the first and the last row to print. The arrows under the preview step through the labels. Set **Copies of each label** if you need more than one, then click **Print**.

Tips:

- A serial number field counts up across the batch, and a date field can add a number of days.
- The data is saved with the label (up to 5,000 rows), so a saved label opens with its data.
- One print job can have up to 10,000 labels. Print larger sets in parts with **From** and **To**.
- The **Server labels from a spreadsheet** template is a ready example with the columns `Hostname`, `IP`, `BMC`, `Serial` and `Role`.

## Saved labels and print history

The **Labels** page shows the labels that you saved on this computer. Click a label to open it. If the label is already open, the app shows its tab. The buttons under each label make a copy ("Shelf - Copy"), export the label to a file, or delete it. Click **Import** to open a label file from another computer.

The **History** page lists the labels that you printed. Click **Open** to open a print in a new tab, or **Print again** to open it with the print dialog. If the saved label of a print is open in a tab, the print opens as a new label that is not saved. The tab of the saved label stays as it is.

## Change the language

The app starts in the language of your system if it has that language, else in English. To change it, click the globe button (for example **EN**) at the bottom of the side bar and select a language. The app keeps your choice. The app has English, Bulgarian, Chinese (Simplified and Traditional), Croatian, Czech, French, German, Hindi, Hungarian, Italian, Japanese, Korean, Marathi, Polish, Portuguese (Brazil), Russian, Spanish, Swedish, Turkish, Ukrainian and Vietnamese. You can also change it in **Settings**. Templates and symbol names stay in English.

## Label size detection

The app gets the size of the loaded roll when a printer connects, and when you close the cover after you change the roll. The size comes from the printer, from a size that you saved for that roll, or from the roll list in the app. A new, empty label changes to that size. If the app cannot find the size, select it in the **NIIMBOT roll** list and click **Save** under the list.

## Use with AI assistants (MCP)

An AI assistant on the same computer can make labels, look at a preview and print through the Model Context Protocol. The server is off by default.

1. Go to **Settings**, **AI assistants (MCP)**, and select **Allow AI assistants to use OwnYourNiimbot**.
2. Copy the setup for your assistant from the same section.

| Assistant | Setup |
|---|---|
| Claude Code | Run the **Claude Code command** in a terminal. |
| Claude Desktop | Add the JSON to `claude_desktop_config.json`, then restart Claude Desktop. |
| Other MCP clients, for example Mistral Vibe, Gemini CLI, Codex, Cursor or a client that runs GLM | Use `http://127.0.0.1:47821/mcp` with the header `Authorization: Bearer <token>`. |

The port stays the same from one start to the next. If another program uses it, the app waits 5 seconds for it and then uses the next free port until the app closes. Settings shows the address in use, and the Claude Code and Claude Desktop setups find it by themselves.

The assistant can list rolls and templates, create and edit labels, preview them as the printer prints them, save them and print them. It can also save a support bundle to your Downloads folder. A label from an assistant can have text, barcodes, QR, Data Matrix, Aztec and PDF417 codes, shapes, lines, symbols, pictures, PDF pages, dates, serial numbers and tables, and the assistant can turn elements and make single words bold, italic, underlined or struck through. It gets the print area of each label. A label that an assistant opens in the app opens in a new tab, and your open labels stay as they are. The server accepts connections from this computer only and needs the token. By default, the app asks you before an assistant prints. After an app update, reconnect the assistant (for example, run `/mcp` in Claude Code).

## Updates

The installed app checks the [Releases](https://github.com/JakeSmithQUT/OwnYourNiimbot/releases) page when it starts and every 6 hours. On Windows and with the Linux AppImage, a small window shows the download, then the installer shows its progress and the app opens again with a **What's new** link. Click **Start without updating** to use the app while it downloads. A **Restart to update** button shows when the update is ready. Your open tabs, also with changes that are not saved, come back after the restart. On macOS, with the portable Windows app and with the .deb package, a bar links to the new release. To turn off the check, go to **Settings**, **Updates**.

## Privacy

The app has no account, no analytics and no cloud service. The update check is its only internet connection: it asks GitHub for the latest release, and GitHub gets the app version and your IP address. Labels, open tabs, history and settings stay in the app data folder (**Settings**, **Open data folder**).

## Report a problem

To report a problem, open an issue on GitHub and add a support bundle. Go to the **Printer** page and click **Save support bundle**. If the problem is with a print, try the print first, so that the bundle has the printer log of it. An AI assistant that is connected to the app can also save the bundle for you.

The bundle is a JSON file that you can read before you send it. It holds the settings, the state of the app and the printer, the layout of your labels (sizes, positions, fonts and element types) and the troubleshooting log. It leaves out the content of labels (text, codes, images, PDF files and data), label names, the print history, the serial numbers of the printer and the roll, the Bluetooth address, the assistant token, and your user name, computer name and home folder.

The troubleshooting log keeps app events, errors, crashes and the communication with the printer, also over restarts. The app writes it to the `logs` folder in its data folder and keeps up to 4 MB. Each line is cleaned before it is written: file paths outside the app, web addresses, e-mail and network addresses, serial numbers, long numbers and IDs, and text in quotes are replaced. The log never holds the image data that is sent to the printer. To delete the log, click **Clear log** on the **Printer** page.

## Move to another computer

1. Go to **Settings**, **Data**, and click **Export data…**. The app saves your saved labels, the print history, the settings and the remembered roll sizes in one file. The file includes the AI assistant token only if you select **Include the AI assistant token**.
2. On the other computer, click **Import data…** and select the file. The app checks every label in the file before it saves anything, and shows what the file contains. It asks before it replaces labels or settings that are already on that computer. Import data does not turn on AI assistant access, and it uses the token from the file only if you select **Use the AI assistant token from this file**.

## Build from source

You need Node.js 22 or later and Git.

```bash
git clone https://github.com/JakeSmithQUT/OwnYourNiimbot.git
cd OwnYourNiimbot
npm install
npm run dev
```

| Command | Result |
|---|---|
| `npm run dev` | Starts the app with live reload |
| `npm test` | Runs the tests |
| `npm run typecheck` | Checks the TypeScript types |
| `npm run build` | Builds the app into `dist/` |
| `npm run dist:win`, `dist:mac`, `dist:linux` | Builds the installers into `release/` |
| `npm run install:dev` | Windows only. Installs a dev build that runs next to the released app, with its own data folder |

[docs/development.md](docs/development.md) describes the project layout, translations, tests and the release procedure. [docs/protocol.md](docs/protocol.md) describes the printer protocol.

## Legal

OwnYourNiimbot is an independent project. NIIMBOT did not make, approve or support it. NIIMBOT is a trademark of its owner, and the name is used only to identify compatible printers. The repository contains no code, images, fonts, templates or translations from the official app. The included fonts and libraries keep their own licences ([THIRD_PARTY_LICENSES.txt](THIRD_PARTY_LICENSES.txt)).

## Licence

MIT. Refer to [LICENSE](LICENSE).
