---
title: Common problems
description: Fixes for the most frequent issues with configuration, models, permissions, and help.
order: 1
tags: problems, support, diagnostics, errors
---
# Common problems

## I can't find an option in Settings

Use the **Search settings** field at the top of the Settings sidebar. It looks through the names, descriptions, and choices of the options on every page, with or without accents, in the language Rocket is using. Click a result, or press Enter to open the first one, and Rocket opens the page and highlights the option.

## The model picker is empty

- Confirm a provider is configured: [Pleiades](doc:configurar/pleiades) or a [local provider](doc:configurar/provedores-locais).
- Check that the server is running and the address is correct.
- For local providers, confirm the model was downloaded and the service is running.
- Open the status menu at the bottom of the sidebar to see the connection state.

## The agent cannot access a file

Add the folder to authorized folders and try again. Use the absolute path or the workspace folder as a starting point. Avoid authorizing broad directories.

## Pleiades access fails

- Check URL and credential under **Library → Pleiades**.
- Check that the computer has a network route to the server.
- If the internal network uses a proxy or custom certificate, contact infrastructure staff.
- Diagnostics under **Settings → Debug** can help identify connection failures.

## The built-in browser does not open a page

- The built-in browser is available in the desktop app.
- Confirm the computer has access to the desired page.
- Actions blocked by **browser guards** are intentional; review the rules in Settings.
- In an offline environment, external pages will not be reachable.

## Answers are slow or interrupted

- Check that the model is still loaded on the inference server.
- Try a smaller model or a local provider.
- If the workspace has large documents, temporarily disable RAG or reduce `topK`.

## The "Rocket hit an unexpected error" screen appears

The interface failed, but your conversations and files are kept.

1. Click **Reload**.
2. If the error comes back, open **Technical details** and click **Copy details** to include them in your report. Nothing is sent automatically.
3. In the desktop app, **Open logs folder** shows the local server logs, when available.

## A low disk space warning appears

Rocket warns you when less than 10 GB is free on a disk it uses, and again below 2 GB. On small disks, the limits are 10% and 2% of the disk size. The warning says which disk it is and what it holds: Rocket data, local models, or workspaces with their RAG index.

- Remove local models you don't use. In Ollama, `ollama list` shows the installed models and `ollama rm model-name` removes one.
- Empty the Trash or Recycle Bin, and delete or move large files.

Rocket never deletes anything on its own. The warning stays on screen until you close it and is also kept in **Notifications**. While space stays low, it repeats once a day. On macOS, Finder may show more free space than Rocket, because it includes space the system can still reclaim.

## Where to find help

- The in-app help center works offline: open **Docs** in the status menu.
- Use **Help → Send feedback** to report a problem or suggest an improvement. The report shows diagnostics before sending and can be copied or saved when there is no network.
- If you use the public repository, you can also open a GitHub issue.
