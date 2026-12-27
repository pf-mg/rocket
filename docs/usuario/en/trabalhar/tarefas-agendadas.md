---
title: Scheduled tasks
description: Schedule a prompt for a date or to repeat, follow its runs and decide what to do with late ones.
order: 5
tags: tasks, schedule, recurring, autonomy
---
# Scheduled tasks

A scheduled task is a prompt that Rocket runs by itself at the time you set, once or on repeating days. The schedule stays on this computer and works without a cloud account.

Rocket must be open and the computer on at the scheduled time. If they are not, nothing runs behind your back: when you return, Rocket asks what to do.

## Create a task

1. Write the prompt in the conversation.
2. On the arrow beside the send button, choose **Create task…**. You can also use **New task** on the **Tasks** screen.
3. Under **Run type**, keep **Single run** or choose **Batch run**, which runs the prompt once for each file, as explained in [Tasks with several files](doc:trabalhar/tarefas-em-lote).
4. Under **When?**, choose a date and time, every day or days of the week. **Now** is for batch runs; for a single run right away, send the message as usual.
5. Choose the main model and, if you like, a fallback model.
6. Check the summary, with the next runs, the timezone, where the models run, the folders and the authorized operations, and click **Create task**.

Each session has at most one task. If the session still has its default name, it becomes **Task: name of the task**. Attachments do not go with the task: keep the files in the workspace folder and mention their names in the prompt.

### Options

- **Autonomy**: in **Fully autonomous**, anything not authorized is blocked and listed in the result. In **Semi-autonomous**, the run stops and waits for your answer. The authorized folders and operations come from [Autonomy and permissions](doc:trabalhar/autonomia-e-permissoes), and the stricter rule always applies. If you allow something after creating the task, use **Update permissions**, at the top of the task session.
- **Include the last result in the next prompt**: useful to compare with the previous run.
- **System notifications**: when finished and on failures, or failures only. They appear only if notifications are turned on in Settings.
- **Run late without asking**: off by default.
- **What the model may use**: the [permission packs](doc:trabalhar/autonomia-e-permissoes) of this task. They start as in the workspace, except for **Run scripts**, and the choice does not change the workspace. Two tasks with **Use the browser** never run together. If something is blocked, the card of the run offers **Allow and repeat**.

## Follow the runs

At the top of the session, a strip shows the next run and the buttons to run now, pause, edit and delete. Below the conversation there is one card per run, with status, duration, model used, summary and generated files. **Open conversation** shows everything that happened in that run.

In the sidebar, a clock marks the session:

| Clock | Status |
| --- | --- |
| Blue | Scheduled |
| Dot animation | Running |
| Green | New result |
| Orange | Needs your answer |
| Red | The last run failed |
| Gray | Paused |

The **Tasks** screen gathers the tasks of every workspace. There you can also set how many runs each provider handles at once: the default is 1 for models on this computer and 4 for network models.

The run history is kept for 30 days.

## Late tasks

If the time passed while Rocket was closed or the computer was asleep, or if a run was interrupted, one notice gathers the pending tasks. For each one, choose:

- **Run now**;
- **Postpone**, by one hour, to tonight or to another time;
- **Skip**.

A task that missed several times raises a single question. When you quit Rocket with active tasks, it lists the ones that will not run.

## Fallback model

The fallback model is used only when the main one is still unavailable after three attempts, in about five minutes. The card shows when and why it was used.

## External cloud

Using an external cloud model requires a confirmation when you create the task, because the prompt and the files it reads are sent in every run. An external fallback asks for its own confirmation. If the provider policy blocks the external cloud, nothing is sent: the task uses an allowed fallback or asks for your attention.

## Archive or delete the session

Archiving the session pauses the task. Deleting the session also deletes the schedule. Rocket warns you first in both cases.
