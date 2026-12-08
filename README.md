# My Task Desk

_Designed & built by **Denis Patel**._

A quick personal task portal. Paste a screenshot (Ctrl+V), type what's needed, pick a priority, press Ctrl+Enter.

- Priority colours: Urgent (red), High (orange), Medium (blue), Low (grey)
- Status colours: Pending (amber), In Progress (purple), Completed (green)
- Dates and every change are logged automatically
- List view or Board view (drag cards between columns)
- Data stays in your browser (IndexedDB). Use **Backup / Restore** to keep a copy or move to another PC.

## Sync across devices
Click **☁ Sync**, paste a fine-grained GitHub token that has *Contents: Read and write* on the private repo `task-desk-data`. Tasks are stored there as `tasks/<id>.json`, screenshots as `images/<hash>.<ext>`. Do this once per device.
