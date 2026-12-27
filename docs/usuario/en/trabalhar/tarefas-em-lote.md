---
title: Tasks with several files
description: Apply the same prompt to each file in a folder, follow the progress and retry only what failed.
order: 6
tags: batch, files, folder, spreadsheet, processed
---
# Tasks with several files

A task can apply the same prompt to each file in a list or a folder, up to 10,000 at a time. Each file has its own conversation and its own result, and the whole set takes a single line in the sidebar.

Rocket must stay open until the end. If it closes, whatever has finished is kept.

## Create

1. Open **Create task…**, on the arrow beside the send button, or **New task**, on the **Tasks** screen.
2. Under **Run type**, choose **Batch run**: the prompt runs once for each chosen file.
3. Choose a folder or individual files. For a folder, you can filter by type and include subfolders. Rocket shows how many files it found.
4. Under **When?**, choose **Now** or a time, which can repeat.
5. Check the summary and click **Test with 3 files**.

If the folder is outside the workspace, Rocket asks you to authorize it. It joins the workspace's authorized folders and is also available to conversations. Hidden files and links that lead out of the folder are ignored.

### The prompt

The prompt is the same for all of them, and Rocket gives the model one file at a time. To mention the file name in the text, write `{{arquivo}}`. In a Library prompt that uses this variable, leave the field blank so that Rocket fills it in.

### Test first

The test processes three files, shows the results and estimates the time for the whole batch. It does not move the originals. The task is saved and nothing else runs until you click **Process** or, if a time is set, **Activate schedule**.

## Results

Results are kept in **Results**, inside the input folder, with one folder per run and, inside it, one per file. You choose to keep the text answer, the files the model creates or both. At the end, the `results.csv` spreadsheet gathers file, status, model and answer, and opens directly in Excel.

Each file is handled on its own, and several can run at the same time. That is why a file shared by all of them, such as a database or a single spreadsheet, is not built during the batch. Ask for one result per file, such as a JSON, and then put them together in a regular conversation.

## Original files

The originals are read-only for the model. To let it change them, select **Allow the model to change the original files**.

With **Move to Processed when done**, Rocket moves each original after saving its result. The option is selected by default in repeating tasks and not in one-time tasks. Subfolders are kept, no file is overwritten, and the ones that failed or were blocked stay where they were. **Return to the input folder**, on the run's card, undoes the moves.

## Follow the progress

The card in the task's session shows the progress bar and a table with each file's status and the model used. Click a row to open that file's conversation.

- **Pause batch** and **Continue**: finished files are not repeated.
- **Cancel batch**: keeps what has finished.
- **Retry only the failed ones**: includes the blocked ones and leaves the others alone.

If Rocket closes midway, the batch comes back paused and appears in the late tasks notice. It continues only when you say so.

## Failures and unavailable models

Each file gets up to two attempts, and one failure does not stop the others. If the provider stops answering for five files in a row, the fallback model takes over the remaining ones. Without a fallback, the batch pauses and lets you know. It also pauses, with the explanation on the card, when five files in a row fail or are blocked for the same reason.

A file shows as **Blocked** when the model needed something that was not authorized and did not deliver the result. The table shows what was denied and how to solve it. If the model delivered the result anyway, the file is **Done**, with a detail such as **1 action denied**. Click it to see what it was.

**With warning** appears when the result may be incomplete: an answer cut by the size limit, files created without the answer, or an answer without any created file.

In **Fully autonomous**, nobody answers the model's questions during the batch. Rocket asks it to decide with what it has and finish.

## Browser, internet and permissions

In batches, the browser and the internet are off, and so are the connectors (MCP). To turn them on, check **Allow browser and internet** when you create or edit the task. With the option checked, the content of the files may be sent to sites and external services.

Batches created before this option keep the browser and internet access they had, and the task session says so. To turn it off, edit the task and uncheck the option.

Terminal commands run only if **Run shell commands** is checked in **Settings > Permissions > Autonomous execution** and if the command is in the allowed list. The default list only has commands that look things up, such as `ls` and `cat`, one per call.

The task keeps the permissions you approved when you created it. If they change later in Settings, the task session shows **Update permissions**, with what will apply. Nothing is extended before you confirm. What you take away in Settings stops applying on the next run or when you continue the batch. Editing and saving the task also updates its permissions, and the summary shows the difference.

## Repeating tasks

In every run the folder is read again and only new or changed files are included. Clear **Process only new or changed files** to process all of them every time.

## External cloud

With an external cloud model, the summary says how many files will be sent and to which model, and asks for your confirmation. Changing the files or the folder asks for a new confirmation.
