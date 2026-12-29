# Hardware tests

- Phase 1 checks that a browser can open the printer serial service and read a valid status.
- [Phase 2](#phase-2-first-print) prints one photo.

# Phase 1: status

This test does not print.

## Before you start

- Do not reset the printer. Do not remove it from Xiaomi Home.
- Charge the printer. Turn it on.
- Close Xiaomi Home on all phones. The printer accepts one Bluetooth link at a time.
- Keep the token ready. You type it only in the app. Do not send it to anyone.

## 1. Pair the printer

1. On the Pixel, open *Settings → Connected devices → Pair new device*.
2. Select the printer. Accept the pairing.
3. If the printer is already paired, keep the pairing.

## 2. Open the app

Use the GitHub Pages URL, or the USB procedure in the [README](../README.md#serve-the-app-to-a-phone).
Use Chrome 138 or later (*Settings → About Chrome*).

If a red banner tells you that Web Serial is not available, stop. Copy the report (step 5).

## 3. Connect

1. Type the token. The app must show "Format OK: 24 hexadecimal characters."
   If it shows another length, note that length only.
2. Tap **Connect**. Chrome shows a list of ports.
3. Select the printer. If the list is empty, cancel, select **Show all serial ports**, and try
   again.

## 4. Read the result

| What the app shows | Meaning |
| --- | --- |
| State, battery, firmware | Success. The token and the protocol work on this model. |
| "The printer reply cannot be decrypted" | The printer answered, but the token is wrong. |
| "No reply to mixed_status after 15 s" | The token is wrong, or the printer ignores this protocol. |
| "Cannot open the port" | Pairing or Bluetooth problem. Turn the printer off and on. |
| No printer in the port list | Chrome does not see the SPP service. Try **Show all serial ports**, then Chrome on Debian. |

Tap **Read status** and **Device info** again. Wait 30 s and tap **Read status** again: this
checks the keep-alive. Then tap **Disconnect**.

## 5. Send the report

1. Tap **Copy report**.
2. Read the report. It must not contain your token, your MAC address or your serial number.
3. Send the report and the table row that matches your result.

# Phase 2: first print

This test prints one photo. It uses one ZINK sheet.

## Before you start

- Charge the printer to 30 % or more.
- Load the paper. A new pack starts with the blue ZINK Smart Sheet. The printer feeds it out
  first, to calibrate the colours. The app shows this phase as `smart_sheet`.
- Do the phase 1 test first, in the same browser.

## 1. Prepare the photo

1. Connect, as in phase 1.
2. Tap **Choose a photo** and select a photo.
3. The preview shows the exact image that the printer gets. The app turns a landscape photo
   by 90° to fill the paper.
4. Use **Rotate 90°** or **Show whole photo** if necessary. Wait for "Ready".

## 2. Print

1. Tap **Print** one time. The button stays disabled until the job ends.
2. Do not move the printer away while the bar moves. The transfer takes about 5 to 15 s.
3. Wait for "Printed." or for an error.

| What the app shows | Meaning | What to do |
| --- | --- | --- |
| "Printed." and a photo comes out | Success | Check the crop and the colours. |
| "Nothing was printed" | The printer refused the job, or the transfer failed before the confirmation | You can try again. |
| "Result unknown" | The printer received the print order, but the app lost track of it | Wait 1 min. Check the printer before you print again. |
| "Printed." but no photo comes out | The printer accepted a file that it cannot print | Send the report. Do not try again. |

## 3. Send the report

1. Tap **Copy report** and read it.
2. Send the report, a photo of the print, and the table row that matches your result.
